import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { ElementSnapshot } from '../../../../core/types';
import { ElementTag } from '../components/ElementTag';

export interface ElementBlockOptions {
  HTMLAttributes: Record<string, string>;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    elementBlock: {
      insertElementBlock: (snapshot: ElementSnapshot) => ReturnType;
    };
  }
}

/**
 * 网页元素引用：行内原子节点，在编辑器中以彩色小标签呈现，
 * 完整快照数据保存在节点 attrs 中（结构化 JSON）。
 */
export const ElementBlock = Node.create<ElementBlockOptions>({
  name: 'elementBlock',
  inline: true,
  group: 'inline',
  atom: true,
  // 不可选中：点击标签不产生 NodeSelection，避免中文输入法组合文本
  // 替换/覆盖标签节点；删除标签请使用标签右上角的叉号。
  selectable: false,
  draggable: false,

  addOptions() {
    return { HTMLAttributes: {} };
  },

  addAttributes() {
    return {
      blockId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-block-id'),
        renderHTML: (attributes) =>
          attributes.blockId ? { 'data-block-id': String(attributes.blockId) } : {},
      },
      snapshot: {
        default: null,
        parseHTML: () => null,
        renderHTML: () => ({}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-element-block]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        'data-element-block': '',
      }),
      '[网页元素]',
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ElementTag);
  },

  addCommands() {
    return {
      insertElementBlock:
        (snapshot) =>
        ({ chain }) =>
          chain()
            .insertContent({
              type: this.name,
              attrs: { blockId: snapshot.id, snapshot },
            })
            .run(),
    };
  },
});
