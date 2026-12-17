import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { TAG_DELETE_META } from '../../../core/constants';

/**
 * 删除 NodeView 对应的行内标签节点（元素标签 / 页面路径标签 / 截图缩略图）。
 *
 * 与 Tiptap NodeView 默认的 deleteNode() 相比，这里会校验位置与节点类型，
 * 并给删除事务打上 TAG_DELETE_META 标记，让 ImeAnchor 在输入法组合期或
 * compositionend 后的保护窗口内明确放行用户主动删除，不再把标签恢复回来。
 */
export function deleteInlineTagNode(
  editor: Editor,
  getPos: () => number | undefined,
  node: ProseMirrorNode,
): boolean {
  if (!editor || editor.isDestroyed) return false;

  let pos: number | undefined;
  try {
    pos = getPos();
  } catch {
    return false;
  }
  if (typeof pos !== 'number' || !Number.isInteger(pos)) return false;

  const { state, view } = editor;
  const { doc } = state;
  if (pos < 0 || pos >= doc.content.size) return false;

  const target = doc.nodeAt(pos);
  if (!target || target.type !== node.type) return false;

  const to = pos + target.nodeSize;
  if (to > doc.content.size) return false;

  const tr = state.tr.delete(pos, to).setMeta(TAG_DELETE_META, true);
  view.dispatch(tr);
  return true;
}
