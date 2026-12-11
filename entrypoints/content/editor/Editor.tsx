import type { JSONContent } from '@tiptap/core';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SAVE_DEBOUNCE_MS } from '../../../core/constants';
import { copyTextToClipboard } from '../../../core/clipboard';
import {
  buildCopyText,
  buildPromptText,
  countElementBlocks,
  countTextCharacters,
} from '../../../core/prompt-builder';
import { getPageKey, loadEditorContent, saveEditorContent } from '../../../core/storage';
import type { AppMode, ToastTone } from '../../../core/types';
import { debounce } from '../../../core/utils';
import type { AppController } from '../app-controller';
import { ElementBlock } from './extensions/ElementBlock';

export interface EditorStats {
  elements: number;
  chars: number;
}

export interface EditorWindowProps {
  controller: AppController;
  mode: AppMode;
  collapsed: boolean;
  onContentHeightChange: (height: number) => void;
  onToast: (message: string, tone: ToastTone) => void;
}

export function EditorWindow({
  controller,
  mode,
  collapsed,
  onContentHeightChange,
  onToast,
}: EditorWindowProps) {
  const [pageKey] = useState(() => getPageKey(location.href));
  const [stats, setStats] = useState<EditorStats>({ elements: 0, chars: 0 });
  const loadedRef = useRef(false);

  const saveDebounced = useMemo(
    () =>
      debounce((doc: JSONContent) => {
        void saveEditorContent(pageKey, doc);
      }, SAVE_DEBOUNCE_MS),
    [pageKey],
  );

  const updateStats = useCallback((instance: { getJSON: () => JSONContent }) => {
    const json = instance.getJSON();
    setStats({
      elements: countElementBlocks(json),
      chars: countTextCharacters(json),
    });
  }, []);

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
    ],
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    editorProps: {
      attributes: {
        class: 'vpb-editor-content',
        spellcheck: 'false',
      },
    },
    onCreate: ({ editor: instance }) => updateStats(instance),
    onUpdate: ({ editor: instance }) => {
      if (loadedRef.current) {
        saveDebounced(instance.getJSON());
      }
      updateStats(instance);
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
      updateStats(editor);
    })();

    return () => {
      cancelled = true;
      saveDebounced.flush();
      controller.detachEditor(editor);
    };
  }, [editor, controller, pageKey, saveDebounced, updateStats]);

  // 页面关闭/刷新前尽可能落盘
  useEffect(() => {
    const handlePageHide = () => saveDebounced.flush();
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [saveDebounced]);

  // 测量编辑器内容高度，供外层窗口做动态高度
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom as HTMLElement;
    let lastHeight = 0;
    const measure = () => {
      const height = Math.ceil(dom.getBoundingClientRect().height);
      if (height > 0 && height !== lastHeight) {
        lastHeight = height;
        onContentHeightChange(height);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dom);
    return () => observer.disconnect();
  }, [editor, onContentHeightChange]);

  const handleCopy = useCallback(async () => {
    if (!editor) return;
    const text = buildPromptText(editor.getJSON());
    if (!text.trim()) {
      onToast('编辑器为空，没有可复制的内容', 'info');
      return;
    }
    // 把当前页面路径放在最前面，方便 AI 定位元素所在页面
    const pagePath = `${location.pathname}${location.search}`;
    const succeeded = await copyTextToClipboard(buildCopyText(text, pagePath));
    if (succeeded) {
      editor.commands.clearContent(true);
      onToast(`已复制提示词（${text.length} 字），输入框已清空`, 'success');
    } else {
      onToast('复制失败：请确认页面已获得焦点或剪贴板权限', 'error');
    }
  }, [editor, onToast]);

  const selectButton = (
    <button
      type="button"
      onClick={() => controller.togglePicking()}
      title="选择页面元素（Alt+Shift+X）"
      aria-label="选择页面元素"
      className={[
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors',
        mode === 'selecting'
          ? 'bg-sky-500 text-white shadow-[0_0_0_3px_rgba(59,130,246,0.25)]'
          : 'bg-white/[0.07] text-neutral-300 hover:bg-white/[0.12] hover:text-white',
      ].join(' ')}
    >
      <CrosshairIcon />
    </button>
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div
        className={collapsed ? 'hidden' : 'flex h-full min-h-0 items-center gap-2 px-2.5 py-2'}
      >
        <div className="flex shrink-0 items-center pl-1">{selectButton}</div>

        <div className="vpb-editor-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-1">
          <EditorContent editor={editor} />
        </div>

        <div className="flex shrink-0 items-center pr-0.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            title="复制提示词"
            aria-label="复制提示词"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-600 text-white shadow-[0_4px_14px_rgba(37,99,235,0.35)] transition-colors hover:bg-sky-500 active:bg-sky-700"
          >
            <CopyIcon />
          </button>
        </div>
      </div>

      {collapsed && (
        <div className="flex h-full items-center gap-3 px-3">
          {selectButton}
          <span className="truncate text-[12.5px] text-neutral-500">
            {stats.elements} 个元素 · {stats.chars} 字
          </span>
          <span className="ml-auto shrink-0 text-[10.5px] text-neutral-600">已折叠</span>
        </div>
      )}
    </div>
  );
}

function CrosshairIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="5" />
      <line x1="12" y1="2" x2="12" y2="6" />
      <line x1="12" y1="18" x2="12" y2="22" />
      <line x1="2" y1="12" x2="6" y2="12" />
      <line x1="18" y1="12" x2="22" y2="12" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
    </svg>
  );
}
