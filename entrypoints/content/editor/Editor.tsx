import type { JSONContent } from '@tiptap/core';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandZMark } from '../../../core/brand-logo';
import { SAVE_DEBOUNCE_MS } from '../../../core/constants';
import { collectElementBlockIds } from '../../../core/prompt-builder';
import { getPageKey, loadEditorContent, saveEditorContent } from '../../../core/storage';
import type { AppMode } from '../../../core/types';
import { debounce } from '../../../core/utils';
import type { AppController } from '../app-controller';
import { ElementBlock } from './extensions/ElementBlock';
import { ImeAnchor } from './extensions/ImeAnchor';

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
  const loadedRef = useRef(false);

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
    await controller.copyPrompt();
  }, [controller]);

  const selectButton = (
    <button
      type="button"
      onClick={() => controller.togglePicking()}
      title={mode === 'selecting' ? '退出选择模式 (Esc)' : '选择页面元素'}
      aria-label={mode === 'selecting' ? '退出选择模式' : '选择页面元素'}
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

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex h-full min-h-0 items-center gap-1.5 px-2.5 py-1.5">
        <div className="flex shrink-0 items-center">{selectButton}</div>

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
