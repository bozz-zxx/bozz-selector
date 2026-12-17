import React, { useEffect } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZERO_WIDTH_SPACE } from '../core/constants';
import { collectElementBlockIds } from '../core/prompt-builder';
import { ElementBlock } from '../entrypoints/content/editor/extensions/ElementBlock';
import { ImeAnchor } from '../entrypoints/content/editor/extensions/ImeAnchor';
import { PagePathTag } from '../entrypoints/content/editor/extensions/PagePathTag';
import { ScreenshotBlock } from '../entrypoints/content/editor/extensions/ScreenshotBlock';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

interface Harness {
  container: HTMLDivElement;
  root: ReturnType<typeof createRoot>;
  editor: Editor;
  onUpdate: ReturnType<typeof vi.fn>;
}

function TestEditor({
  onEditor,
  onUpdate,
}: {
  onEditor: (editor: Editor) => void;
  onUpdate: (editor: Editor) => void;
}) {
  const editor = useEditor({
    extensions: [StarterKit, ElementBlock, PagePathTag, ScreenshotBlock, ImeAnchor],
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'elementBlock',
              attrs: {
                blockId: 'el-1',
                snapshot: {
                  id: 'el-1',
                  tagName: 'button',
                  elementId: '',
                  text: '提交',
                  html: '<button>提交</button>',
                  pageUrl: '',
                  pageTitle: '',
                  timestamp: 0,
                },
              },
            },
            { type: 'text', text: ZERO_WIDTH_SPACE },
            { type: 'pagePathTag', attrs: { path: '/orders' } },
            { type: 'text', text: ZERO_WIDTH_SPACE },
            {
              type: 'screenshotBlock',
              attrs: {
                blockId: 'shot-1',
                screenshot: {
                  id: 'shot-1',
                  dataUrl: 'data:image/png;base64,AA==',
                  width: 20,
                  height: 10,
                  tagName: 'div',
                  pageUrl: '',
                  pageTitle: '',
                  timestamp: 0,
                },
              },
            },
            { type: 'text', text: ZERO_WIDTH_SPACE },
          ],
        },
      ],
    },
    onUpdate: ({ editor: instance }) => onUpdate(instance),
  });

  useEffect(() => {
    if (editor) onEditor(editor);
  }, [editor, onEditor]);

  return React.createElement(EditorContent, { editor });
}

async function renderEditor(): Promise<Harness> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let editor: Editor | null = null;
  const onUpdate = vi.fn();
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(TestEditor, {
        onEditor: (instance) => {
          editor = instance;
        },
        onUpdate: (instance) => onUpdate(collectElementBlockIds(instance.getJSON())),
      }),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  if (!editor) throw new Error('editor 未挂载');
  return { container, root, editor, onUpdate };
}

function clickDeleteButton(container: HTMLElement, label: string): void {
  const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(button).not.toBeNull();
  button?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  button?.click();
}

const hasNode = (editor: Editor, type: string): boolean => {
  let found = false;
  editor.state.doc.descendants((node) => {
    if (node.type.name === type) found = true;
    return true;
  });
  return found;
};

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('标签叉号删除（ElementBlock / PagePathTag / ScreenshotBlock）', () => {
  let harness: Harness | null = null;

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(async () => {
    if (harness) {
      await act(async () => {
        harness?.root.unmount();
      });
      harness = null;
    }
    document.body.innerHTML = '';
  });

  it('点击元素标签叉号删除 elementBlock，并触发 onUpdate 更新元素编号列表', async () => {
    harness = await renderEditor();
    expect(hasNode(harness.editor, 'elementBlock')).toBe(true);

    await act(async () => {
      clickDeleteButton(harness!.container, '删除元素引用');
    });
    await flush();

    expect(hasNode(harness!.editor, 'elementBlock')).toBe(false);
    expect(hasNode(harness!.editor, 'pagePathTag')).toBe(true);
    expect(hasNode(harness!.editor, 'screenshotBlock')).toBe(true);
    expect(harness!.onUpdate).toHaveBeenCalledWith([]);
  });

  it('点击页面路径标签与截图缩略图的叉号分别删除对应节点', async () => {
    harness = await renderEditor();

    await act(async () => {
      clickDeleteButton(harness!.container, '删除页面路径引用');
    });
    await flush();
    expect(hasNode(harness!.editor, 'pagePathTag')).toBe(false);
    expect(hasNode(harness!.editor, 'elementBlock')).toBe(true);
    expect(hasNode(harness!.editor, 'screenshotBlock')).toBe(true);

    await act(async () => {
      clickDeleteButton(harness!.container, '删除元素截图');
    });
    await flush();
    expect(hasNode(harness!.editor, 'screenshotBlock')).toBe(false);
    expect(hasNode(harness!.editor, 'elementBlock')).toBe(true);
  });

  it('输入法组合期间及组合结束后 120ms 保护窗口内点击叉号仍能删除标签', async () => {
    harness = await renderEditor();
    const viewDom = harness.editor.view.dom;

    // 组合期点击元素标签叉号：删除事务带显式标记，不被防覆盖卫士恢复
    await act(async () => {
      viewDom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await act(async () => {
      clickDeleteButton(harness!.container, '删除元素引用');
    });
    await flush();
    expect(hasNode(harness!.editor, 'elementBlock')).toBe(false);

    // 组合结束后的 120ms 保护窗口内点击页面路径标签叉号，同样不被恢复
    await act(async () => {
      viewDom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    await act(async () => {
      clickDeleteButton(harness!.container, '删除页面路径引用');
    });
    await flush();
    expect(hasNode(harness!.editor, 'pagePathTag')).toBe(false);

    // 截图缩略图在保护窗口内也能正常删除
    await act(async () => {
      clickDeleteButton(harness!.container, '删除元素截图');
    });
    await flush();
    expect(hasNode(harness!.editor, 'screenshotBlock')).toBe(false);
    expect(harness!.editor.state.doc.textContent).toBe(ZERO_WIDTH_SPACE.repeat(3));
  });
});
