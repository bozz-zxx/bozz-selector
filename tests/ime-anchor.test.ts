import { Schema, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { AllSelection, EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { TAG_DELETE_META, ZERO_WIDTH_SPACE } from '../core/constants';
import { createImeAnchorPlugin } from '../entrypoints/content/editor/extensions/ImeAnchor';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    text: { group: 'inline' },
    elementBlock: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { blockId: { default: null }, snapshot: { default: null } },
    },
    pagePathTag: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { path: { default: '' } },
    },
    screenshotBlock: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { blockId: { default: null }, screenshot: { default: null } },
    },
  },
});

function createState(nodes: ProseMirrorNode[], cursorAtEnd = true) {
  const doc = schema.node('doc', null, [schema.node('paragraph', null, nodes)]);
  const state = EditorState.create({ doc, plugins: [createImeAnchorPlugin()] });
  if (!cursorAtEnd) return state;
  const endPos = TextSelection.atEnd(state.doc).from;
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, endPos)));
}

function getPagePathTags(doc: ProseMirrorNode): string[] {
  const paths: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'pagePathTag') {
      paths.push(String(node.attrs.path));
    }
  });
  return paths;
}

function getElementBlockIds(doc: ProseMirrorNode): string[] {
  const ids: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'elementBlock') {
      ids.push(String(node.attrs.blockId));
    }
  });
  return ids;
}

function getScreenshotBlockIds(doc: ProseMirrorNode): string[] {
  const ids: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'screenshotBlock') {
      ids.push(String(node.attrs.blockId));
    }
  });
  return ids;
}

describe('ImeAnchor 锚点不变量与 IME 防覆盖卫士', () => {
  it('折叠选区下 IME 组合事务误覆盖 div1 时，自动无损恢复 div1 并保留新输入的中文', () => {
    const div1 = schema.node('elementBlock', {
      blockId: 'div-1',
      snapshot: { id: 'div-1', tagName: 'div', text: '按钮容器' },
    });
    const state = createState([div1, schema.text(ZERO_WIDTH_SPACE)]);
    expect(state.selection.empty).toBe(true);

    // 模拟微软拼音/搜狗拼音在 Shadow DOM readDOMChange 中把整个段落 1..3 替换为“这个按钮去掉”
    const badCompositionTr = state.tr
      .replaceWith(1, 3, schema.text('这个按钮去掉'))
      .setMeta('composition', 1);
    const next = state.apply(badCompositionTr);

    expect(getElementBlockIds(next.doc)).toEqual(['div-1']);
    const paragraph = next.doc.child(0);
    expect(paragraph.child(0).type.name).toBe('elementBlock');
    expect(paragraph.child(0).attrs.blockId).toBe('div-1');
    expect(paragraph.textContent.replaceAll(ZERO_WIDTH_SPACE, '')).toBe('这个按钮去掉');
  });

  it('多元素文档中 IME 组合误吞末尾元素时，全部元素与上下文文字都完整保留', () => {
    const div1 = schema.node('elementBlock', { blockId: 'div-1' });
    const btn2 = schema.node('elementBlock', { blockId: 'btn-2' });
    const state = createState([
      div1,
      schema.text('前面的文字'),
      btn2,
      schema.text(ZERO_WIDTH_SPACE),
    ]);

    // 模拟组合事务吞掉 btn2（位置 7..9）并写入“改红”
    const paragraphEnd = state.doc.content.size - 1;
    const tr = state.tr
      .replaceWith(paragraphEnd - 2, paragraphEnd, schema.text('改红'))
      .setMeta('composition', 2);
    const next = state.apply(tr);

    expect(getElementBlockIds(next.doc)).toEqual(['div-1', 'btn-2']);
    expect(next.doc.textContent.replaceAll(ZERO_WIDTH_SPACE, '')).toBe('前面的文字改红');
  });

  it('标签后的零宽空格被删掉后自动补回，并把折叠光标移到锚点右侧', () => {
    const div1 = schema.node('elementBlock', { blockId: 'div-1' });
    const state = createState([div1, schema.text(ZERO_WIDTH_SPACE)]);

    // 模拟用户按 Backspace 删掉 ZWSP（位置 2..3）
    const next = state.apply(state.tr.delete(2, 3));
    const paragraph = next.doc.child(0);
    expect(paragraph.childCount).toBe(2);
    expect(paragraph.child(1).isText).toBe(true);
    expect(paragraph.child(1).text).toBe(ZERO_WIDTH_SPACE);
    expect(next.selection.from).toBe(3);
  });

  it('标签后已有真实文字时不重复插入零宽空格', () => {
    const div1 = schema.node('elementBlock', { blockId: 'div-1' });
    const state = createState([div1, schema.text('已有文字')]);

    const next = state.apply(state.tr.insertText('补充', nextEndPos(state)));
    const text = next.doc.textContent;
    expect(text).toBe('已有文字补充');
    expect(text.includes(ZERO_WIDTH_SPACE)).toBe(false);
  });

  it('元素标签后为「零宽空格 + 自动空格」时视为已有文本锚点，继续输入不会重插锚点', () => {
    const div1 = schema.node('elementBlock', { blockId: 'div-1' });
    const state = createState([div1, schema.text(`${ZERO_WIDTH_SPACE} `)]);

    const next = state.apply(state.tr.insertText('改一下', nextEndPos(state)));
    expect(getElementBlockIds(next.doc)).toEqual(['div-1']);
    expect(next.doc.child(0).child(1).text).toBe(`${ZERO_WIDTH_SPACE} 改一下`);
  });

  it('非组合期主动删除元素标签（如点击 × 或 Backspace）正常放行，不被误拦', () => {
    const div1 = schema.node('elementBlock', { blockId: 'div-1' });
    const state = createState([div1, schema.text(ZERO_WIDTH_SPACE)]);

    const next = state.apply(state.tr.delete(1, 2));
    expect(getElementBlockIds(next.doc)).toEqual([]);
  });

  it('组合期带显式删除标记的元素标签事务正常删除，不被防覆盖卫士恢复', () => {
    const div1 = schema.node('elementBlock', { blockId: 'div-1' });
    const state = createState([div1, schema.text(ZERO_WIDTH_SPACE)]);

    const deleteTr = state.tr
      .delete(1, 2)
      .setMeta('composition', 1)
      .setMeta(TAG_DELETE_META, true);
    const next = state.apply(deleteTr);

    expect(getElementBlockIds(next.doc)).toEqual([]);
  });

  it('组合期（120ms 保护窗口）带显式删除标记的页面路径标签事务不被恢复', () => {
    const pathTag = schema.node('pagePathTag', { path: '/orders?tab=1' });
    let state = createState([pathTag, schema.text(ZERO_WIDTH_SPACE)]);
    // 模拟 compositionend 后紧接着点击叉号：事务已不在组合期，但仍在 120ms 保护窗口内
    const view = {
      state,
      root: document,
      composing: false,
      hasFocus: () => true,
      dispatch(tr: typeof state.tr) {
        state = state.apply(tr);
      },
    };
    const plugin = createImeAnchorPlugin();
    const handler = plugin.props.handleDOMEvents?.compositionend as
      | ((view: unknown) => boolean)
      | undefined;
    expect(handler).toBeTypeOf('function');
    handler?.(view);

    const deleteTr = state.tr.delete(1, 2).setMeta(TAG_DELETE_META, true);
    const next = state.apply(deleteTr);

    expect(getPagePathTags(next.doc)).toEqual([]);
  });

  it('截图缩略图删除事务正常生效，且不受组合期防覆盖逻辑影响', () => {
    const screenshot = schema.node('screenshotBlock', {
      blockId: 'shot-1',
      screenshot: { id: 'shot-1', dataUrl: 'data:image/png;base64,aa' },
    });
    const state = createState([screenshot, schema.text(ZERO_WIDTH_SPACE)]);

    const next = state.apply(
      state.tr
        .delete(1, 2)
        .setMeta('composition', 1)
        .setMeta(TAG_DELETE_META, true),
    );

    expect(getScreenshotBlockIds(next.doc)).toEqual([]);
  });

  it('页面路径标签同样具备锚点不变量：零宽空格被删后自动补回', () => {
    const pathTag = schema.node('pagePathTag', { path: '/orders?tab=1' });
    const state = createState([pathTag, schema.text(ZERO_WIDTH_SPACE)]);
    const next = state.apply(state.tr.delete(2, 3));
    const paragraph = next.doc.child(0);
    expect(paragraph.childCount).toBe(2);
    expect(paragraph.child(1).isText).toBe(true);
    expect(paragraph.child(1).text).toBe(ZERO_WIDTH_SPACE);
    expect(getPagePathTags(next.doc)).toEqual(['/orders?tab=1']);
  });

  it('折叠选区下 IME 组合事务误覆盖页面路径标签时自动恢复并保留中文', () => {
    const pathTag = schema.node('pagePathTag', { path: '/orders?tab=1' });
    const state = createState([pathTag, schema.text(ZERO_WIDTH_SPACE)]);
    const badCompositionTr = state.tr
      .replaceWith(1, 3, schema.text('改一下'))
      .setMeta('composition', 1);
    const next = state.apply(badCompositionTr);
    expect(getPagePathTags(next.doc)).toEqual(['/orders?tab=1']);
    expect(next.doc.child(0).child(0).type.name).toBe('pagePathTag');
    expect(next.doc.textContent.replaceAll(ZERO_WIDTH_SPACE, '')).toBe('改一下');
  });

  it('全选（非空选区）后用中文输入法替换内容时尊重标准全选覆盖语义', () => {
    const div1 = schema.node('elementBlock', { blockId: 'div-1' });
    let state = createState([div1, schema.text(ZERO_WIDTH_SPACE)]);
    state = state.apply(state.tr.setSelection(new AllSelection(state.doc)));
    expect(state.selection.empty).toBe(false);

    const tr = state.tr
      .replaceSelectionWith(schema.text('全新内容'))
      .setMeta('composition', 3);
    const next = state.apply(tr);
    expect(getElementBlockIds(next.doc)).toEqual([]);
    expect(next.doc.textContent).toBe('全新内容');
  });
});

function nextEndPos(state: EditorState): number {
  return TextSelection.atEnd(state.doc).from;
}
