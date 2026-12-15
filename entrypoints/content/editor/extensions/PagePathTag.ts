import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { PagePathTagView } from '../components/PathTag';

export interface PagePathTagOptions {
  HTMLAttributes: Record<string, string>;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    pagePathTag: {
      insertPagePathTag: (path: string) => ReturnType;
    };
  }
}

/**
 * 页面路径引用：行内原子节点，以与元素标签协调但可区分的样式呈现。
 * 路径保存在 attrs.path 中，随编辑器 JSON 一起持久化与还原。
 */
export const PagePathTag = Node.create<PagePathTagOptions>({
  name: 'pagePathTag',
  inline: true,
  group: 'inline',
  atom: true,
  // 与元素标签一致：不可选中、不可拖拽，删除使用标签上的叉号
  selectable: false,
  draggable: false,

  addOptions() {
    return { HTMLAttributes: {} };
  },

  addAttributes() {
    return {
      path: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-path') ?? '',
        renderHTML: (attributes) => ({
          'data-path': typeof attributes.path === 'string' ? attributes.path : '',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-page-path-tag]' }];
  },

  renderHTML({ HTMLAttributes }) {
    const path =
      typeof HTMLAttributes['data-path'] === 'string' ? HTMLAttributes['data-path'] : '';
    return [
      'span',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        'data-page-path-tag': '',
      }),
      path || '[页面路径]',
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(PagePathTagView);
  },

  addCommands() {
    return {
      insertPagePathTag:
        (path: string) =>
        ({ chain }) =>
          chain()
            .insertContent({
              type: this.name,
              attrs: { path },
            })
            .run(),
    };
  },
});
