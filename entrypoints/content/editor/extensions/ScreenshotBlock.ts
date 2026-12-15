import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { ScreenshotSnapshot } from '../../../../core/types';
import { ScreenshotThumb } from '../components/ScreenshotThumb';

export interface ScreenshotBlockOptions {
  HTMLAttributes: Record<string, string>;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    screenshotBlock: {
      insertScreenshotBlock: (screenshot: ScreenshotSnapshot) => ReturnType;
    };
  }
}

/**
 * 元素截图引用：行内原子节点，在编辑器中以缩略图呈现，
 * 完整截图数据保存在节点 attrs.screenshot 中（可 JSON 序列化）。
 */
export const ScreenshotBlock = Node.create<ScreenshotBlockOptions>({
  name: 'screenshotBlock',
  inline: true,
  group: 'inline',
  atom: true,
  // 与元素标签一致：不可选中、不可拖拽，删除使用缩略图上的叉号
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
      screenshot: {
        default: null,
        parseHTML: () => null,
        renderHTML: () => ({}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-screenshot-block]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        'data-screenshot-block': '',
      }),
      '[元素截图]',
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ScreenshotThumb);
  },

  addCommands() {
    return {
      insertScreenshotBlock:
        (screenshot) =>
        ({ chain }) =>
          chain()
            .insertContent({
              type: this.name,
              attrs: { blockId: screenshot.id, screenshot },
            })
            .run(),
    };
  },
});
