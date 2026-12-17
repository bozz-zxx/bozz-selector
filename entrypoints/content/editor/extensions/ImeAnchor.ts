import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { TAG_DELETE_META, ZERO_WIDTH_SPACE } from '../../../../core/constants';
import { createLogger } from '../../../../core/logger';

export const IME_ANCHOR_PLUGIN_KEY = new PluginKey('imeAnchor');

const logger = createLogger('ime-anchor');

function selectionSummary(selection: { from: number; to: number; empty: boolean }): {
  type: string;
  from: number;
  to: number;
  empty: boolean;
} {
  return {
    type: (selection as { constructor?: { name?: string } }).constructor?.name ?? 'Selection',
    from: selection.from,
    to: selection.to,
    empty: selection.empty,
  };
}

function domSelectionSummary(view: EditorView): Record<string, unknown> {
  try {
    const root = view.root as Document & { getSelection?: () => Selection | null };
    const selection = root.getSelection ? root.getSelection() : null;
    if (!selection) return { available: false };
    return {
      available: true,
      collapsed: selection.isCollapsed,
      anchorNode: selection.anchorNode ? selection.anchorNode.nodeName : null,
      anchorOffset: selection.anchorOffset,
      focusNode: selection.focusNode ? selection.focusNode.nodeName : null,
      focusOffset: selection.focusOffset,
    };
  } catch (error) {
    return { available: false, error: error instanceof Error ? error.name : 'error' };
  }
}

/** compositionend 之后仍可能延迟触发 DOMObserver flush 的保护窗口（ms） */
const POST_COMPOSITION_GUARD_MS = 120;

interface ElementBlockRecord {
  pos: number;
  node: ProseMirrorNode;
  key: string;
}

function isInlineTagNode(node: ProseMirrorNode): boolean {
  return node.type.name === 'elementBlock' || node.type.name === 'pagePathTag';
}

function collectInlineTags(doc: ProseMirrorNode): ElementBlockRecord[] {
  const records: ElementBlockRecord[] = [];
  let fallbackIndex = 0;
  doc.descendants((node, pos) => {
    if (!isInlineTagNode(node)) return true;
    let key: string;
    if (node.type.name === 'elementBlock') {
      key =
        typeof node.attrs?.blockId === 'string' && node.attrs.blockId
          ? `element:${node.attrs.blockId}`
          : `element:__anon_${fallbackIndex++}`;
    } else {
      const path = typeof node.attrs?.path === 'string' ? node.attrs.path : '';
      key = `path:${path}:${fallbackIndex++}`;
    }
    records.push({ pos, node, key });
    return false;
  });
  return records;
}

/**
 * 输入法锚点不变量 + 组合期元素防覆盖卫士。
 *
 * 两层协同防护彻底解决中文输入法（微软拼音/搜狗等）在 Shadow DOM + ProseMirror 中
 * 偶发覆盖已选 elementBlock 的问题：
 *
 * 1. 组合期防覆盖卫士：
 *    当变更前选区为折叠选区（用户只是在输入中文，并未框选标签），且事务处于 IME 组合期
 *    （含 compositionend 后的短时 DOM flush 窗口）时，若文档中原有的行内标签（元素标签或
 *    页面路径标签）被意外删减，自动在同一事务链中无损恢复被吞掉的标签，并保留新上屏的中文在其后。
 *    用户主动点击标签叉号的删除事务带有 TAG_DELETE_META 标记，会明确放行；
 *    不影响普通退格删除、全选覆盖或清空文档。
 *
 * 2. 锚点不变量：
 *    每次文档变更后检查所有行内标签，确保每个标签后面都紧跟一个文本节点
 *    （缺失时补入不可见零宽空格 ZERO_WIDTH_SPACE），防止退格删掉锚点、撤销/重做或
 *    恢复旧存储内容后组合范围失去文本节点依附。
 */
export function createImeAnchorPlugin(): Plugin {
  let composingActive = false;
  let lastCompositionEndAt = 0;

  return new Plugin({
    key: IME_ANCHOR_PLUGIN_KEY,

    props: {
      handleDOMEvents: {
        compositionstart: (view: EditorView) => {
          composingActive = true;
          // 若异常情况下选区正好是行内标签的 NodeSelection，立即将光标移到标签后的文本锚点右侧
          const { selection, doc } = view.state;
          const tagNodeSelection =
            selection instanceof NodeSelection && isInlineTagNode(selection.node);
          logger.log('compositionstart', {
            selection: selectionSummary(selection),
            domSelection: domSelectionSummary(view),
            docSize: doc.content.size,
            tagNodeSelection,
            nodeType: tagNodeSelection ? selection.node.type.name : null,
            composing: view.composing,
            hasFocus: view.hasFocus(),
            lastCompositionEndAt,
            sinceCompositionEndMs: lastCompositionEndAt
              ? Date.now() - lastCompositionEndAt
              : null,
          });
          if (
            selection instanceof NodeSelection &&
            isInlineTagNode(selection.node)
          ) {
            const afterPos = selection.to;
            const afterNode = doc.resolve(afterPos).nodeAfter;
            const tr = view.state.tr;
            if (!afterNode || !afterNode.isText) {
              tr.insertText(ZERO_WIDTH_SPACE, afterPos);
              tr.setSelection(TextSelection.create(tr.doc, afterPos + 1));
              logger.log('compositionstart: 在标签后补 ZWSP 锚点', {
                afterPos,
                nextSelectionFrom: afterPos + 1,
              });
            } else {
              tr.setSelection(TextSelection.create(tr.doc, Math.min(afterPos + 1, tr.doc.content.size)));
              logger.log('compositionstart: 复用已有文本锚点', {
                afterPos,
                nextSelectionFrom: Math.min(afterPos + 1, tr.doc.content.size),
              });
            }
            view.dispatch(tr);
          }
          return false;
        },
        compositionend: (view: EditorView) => {
          composingActive = false;
          lastCompositionEndAt = Date.now();
          logger.log('compositionend', {
            selection: selectionSummary(view.state.selection),
            domSelection: domSelectionSummary(view),
            docSize: view.state.doc.content.size,
            composing: view.composing,
            hasFocus: view.hasFocus(),
            composingActive,
            lastCompositionEndAt,
          });
          return false;
        },
      },
    },

    appendTransaction: (transactions, oldState, newState) => {
      if (!transactions.some((tr) => tr.docChanged)) return null;

      const isCompositionTx =
        composingActive ||
        Date.now() - lastCompositionEndAt <= POST_COMPOSITION_GUARD_MS ||
        transactions.some(
          (tr) =>
            tr.getMeta('composition') !== undefined ||
            tr.getMeta('uiEvent') === 'input' && composingActive,
        );
      // 用户点击标签叉号产生的删除事务带显式标记：即使正处于输入法组合期或
      // compositionend 后的 120ms 保护窗口内，也必须放行，不能被防覆盖卫士恢复。
      const hasExplicitTagDelete = transactions.some(
        (tr) => tr.docChanged && tr.getMeta(TAG_DELETE_META) === true,
      );
      const txMeta = transactions.map((tr) => ({
        docChanged: tr.docChanged,
        steps: tr.steps.length,
        compositionMeta: tr.getMeta('composition') ?? null,
        uiEvent: tr.getMeta('uiEvent') ?? null,
        tagDeleteMeta: tr.getMeta(TAG_DELETE_META) ?? null,
      }));
      logger.log('appendTransaction', {
        txCount: transactions.length,
        txMeta,
        composingActive,
        sinceCompositionEndMs: lastCompositionEndAt ? Date.now() - lastCompositionEndAt : null,
        withinPostCompositionGuard:
          lastCompositionEndAt > 0 && Date.now() - lastCompositionEndAt <= POST_COMPOSITION_GUARD_MS,
        isCompositionTx,
        hasExplicitTagDelete,
        oldSelection: selectionSummary(oldState.selection),
        newSelection: selectionSummary(newState.selection),
        oldSelectionEmpty: oldState.selection.empty,
        newSelectionEmpty: newState.selection.empty,
        oldDocSize: oldState.doc.content.size,
        newDocSize: newState.doc.content.size,
      });

      let tr = newState.tr;
      let modified = false;

      // 防护 1：折叠选区下的 IME 组合事务意外删减了行内标签时，立即无损恢复；
      // 显式点击叉号删除标签的事务不在此列
      if (isCompositionTx && oldState.selection.empty && !hasExplicitTagDelete) {
        const oldBlocks = collectInlineTags(oldState.doc);
        if (oldBlocks.length > 0) {
          const newKeys = new Set(collectInlineTags(newState.doc).map((b) => b.key));
          const missingBlocks = oldBlocks.filter((b) => !newKeys.has(b.key));
          logger.log('防护1: 检查行内标签缺失', {
            oldBlockCount: oldBlocks.length,
            newBlockCount: newKeys.size,
            missingCount: missingBlocks.length,
            missingKeys: missingBlocks.map((b) => b.key),
            oldSelectionEmpty: oldState.selection.empty,
          });

          if (missingBlocks.length > 0) {
            // 从后往前恢复，避免前面插入改变后续位置的偏移
            for (const missing of [...missingBlocks].reverse()) {
              let mappedPos = missing.pos;
              for (const prevTr of transactions) {
                mappedPos = prevTr.mapping.map(mappedPos, -1);
              }
              const clampedPos = Math.max(1, Math.min(mappedPos, tr.doc.content.size - 1));
              const resolved = tr.doc.resolve(clampedPos);
              // 确保插入点位于可容纳行内节点的父块内（如 paragraph）
              const insertPos = resolved.parent.inlineContent
                ? clampedPos
                : TextSelection.near(resolved).from;
              logger.log('防护1: 恢复缺失标签', {
                key: missing.key,
                nodeType: missing.node.type.name,
                originalPos: missing.pos,
                mappedPos,
                clampedPos,
                insertPos,
              });

              tr = tr.insert(insertPos, missing.node);
              modified = true;
            }

            // 恢复被吞的标签后，将光标保持在原新选区（映射后）位置，使新上屏文字保留在标签后
            const mappedSelectionPos = tr.mapping.map(newState.selection.to, 1);
            const safeSelection = TextSelection.near(
              tr.doc.resolve(Math.max(1, Math.min(mappedSelectionPos, tr.doc.content.size - 1))),
              1,
            );
            logger.log('防护1: 恢复后映射选区', {
              newSelectionTo: newState.selection.to,
              mappedSelectionPos,
              safeSelection: selectionSummary(safeSelection),
            });
            tr = tr.setSelection(safeSelection);
          }
        }
      }

      // 防护 2：锚点不变量——保证每个行内标签后面都有文本节点
      const docToCheck = tr.doc;
      const missingAnchorPositions: number[] = [];
      docToCheck.descendants((node, pos) => {
        if (!isInlineTagNode(node)) return true;
        const afterPos = pos + node.nodeSize;
        const after = docToCheck.resolve(afterPos).nodeAfter;
        if (after && after.isText) return false;
        missingAnchorPositions.push(afterPos);
        return false;
      });

      logger.log('防护2: 锚点不变量检查', {
        missingAnchorCount: missingAnchorPositions.length,
        missingAnchorPositions,
        selection: selectionSummary(tr.selection),
        docSize: tr.doc.content.size,
      });

      if (missingAnchorPositions.length > 0) {
        const prevSelection = tr.selection;
        for (const pos of [...missingAnchorPositions].reverse()) {
          tr = tr.insertText(ZERO_WIDTH_SPACE, pos);
          modified = true;
        }
        // 如果折叠光标原本刚好停在某个刚补齐锚点的标签右侧，顺手把光标移到 ZWSP 右侧
        if (prevSelection.empty && missingAnchorPositions.includes(prevSelection.from)) {
          const nextCursor = tr.mapping.map(prevSelection.from, 1);
          logger.log('防护2: 光标位于补齐锚点位置，移动到 ZWSP 右侧', {
            prevSelectionFrom: prevSelection.from,
            nextCursor: Math.min(nextCursor, tr.doc.content.size - 1),
          });
          tr = tr.setSelection(
            TextSelection.create(tr.doc, Math.min(nextCursor, tr.doc.content.size - 1)),
          );
        }
      }

      logger.log('appendTransaction 完成', {
        modified,
        resultSelection: selectionSummary(tr.selection),
        resultDocSize: tr.doc.content.size,
      });
      return modified ? tr : null;
    },
  });
}

export const ImeAnchor = Extension.create({
  name: 'imeAnchor',

  addProseMirrorPlugins() {
    return [createImeAnchorPlugin()];
  },
});
