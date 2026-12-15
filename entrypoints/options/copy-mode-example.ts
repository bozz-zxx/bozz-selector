import type { JSONContent } from '@tiptap/core';
import { ZERO_WIDTH_SPACE } from '../../core/constants';
import { buildCopyText, buildPromptText } from '../../core/prompt-builder';
import type { CopyMode, ElementSnapshot } from '../../core/types';

/** 示例页面的路径，与真实复制内容开头保持一致 */
export const COPY_MODE_EXAMPLE_PAGE_PATH = '/products/list?page=2';

/** 示例中的用户修改说明 */
export const COPY_MODE_EXAMPLE_INSTRUCTION = '把卡片间距调大一点，按钮改成圆角';

/** 固定的示例元素快照：带样式、三层以上嵌套 div 与按钮的商品卡片 */
export const COPY_MODE_EXAMPLE_SNAPSHOT: ElementSnapshot = {
  id: 'example-product-card',
  tagName: 'div',
  elementId: 'product-card',
  text: '无线降噪耳机 新品 已售 2.3 万 ¥599 ¥899 包邮 7天退换 加入购物车',
  html: '<div id="product-card" data-sku="A-1024"><div data-role="head"><div data-role="title">无线降噪耳机</div><div data-role="meta"><span data-role="badge">新品</span><span data-role="sales">已售 2.3 万</span></div></div><div data-role="body"><div data-role="price-row"><div data-role="price">¥599</div><div data-role="origin-price">¥899</div></div><div data-role="tags"><span data-role="tag">包邮</span><span data-role="tag">7天退换</span></div></div><button type="button" data-action="add-to-cart" aria-label="加入购物车">加入购物车</button></div>',
  compactHtml:
    '<div id="product-card" data-sku="A-1024"><div>…</div><div>…</div><button type="button" data-action="add-to-cart" aria-label="加入购物车">加入购物车</button></div>',
  cssStyles:
    'div#product-card { display: flex; flex-direction: column; gap: 12px; width: 320px; padding-top: 16px; padding-right: 16px; padding-bottom: 16px; padding-left: 16px; font-size: 14px; line-height: 20px; color: rgb(17, 24, 39); background-color: rgb(255, 255, 255); border-radius: 8px; box-shadow: rgba(15, 20, 25, 0.06) 0px 2px 8px 0px; border: 1px solid rgb(229, 231, 235); }',
  pageUrl: `https://example.com${COPY_MODE_EXAMPLE_PAGE_PATH}`,
  pageTitle: '商品列表 - 示例商城',
  timestamp: 1700000000000,
};

/** 固定的示例文档 JSON，与编辑器持久化结构一致 */
export const COPY_MODE_EXAMPLE_DOC: JSONContent = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        {
          type: 'elementBlock',
          attrs: {
            blockId: COPY_MODE_EXAMPLE_SNAPSHOT.id,
            snapshot: COPY_MODE_EXAMPLE_SNAPSHOT,
          },
        },
        { type: 'text', text: `${ZERO_WIDTH_SPACE}${COPY_MODE_EXAMPLE_INSTRUCTION}` },
      ],
    },
  ],
};

export interface CopyModeExample {
  mode: CopyMode;
  text: string;
  charCount: number;
}

export interface CopyModeExamples {
  normal: CopyModeExample;
  compact: CopyModeExample;
  /** 简洁模式相对普通模式节省的字符比例（四舍五入百分比） */
  savedPercent: number;
}

/** 通过真实复制链路生成指定模式的示例文本 */
export function buildCopyModeExampleText(
  mode: CopyMode,
  doc: JSONContent = COPY_MODE_EXAMPLE_DOC,
  pagePath: string = COPY_MODE_EXAMPLE_PAGE_PATH,
): string {
  return buildCopyText(buildPromptText(doc, mode), pagePath, mode);
}

/** 生成普通模式与简洁模式的完整示例对比数据 */
export function buildCopyModeExamples(): CopyModeExamples {
  const normalText = buildCopyModeExampleText('normal');
  const compactText = buildCopyModeExampleText('compact');
  const savedPercent =
    normalText.length > 0
      ? Math.max(0, Math.round((1 - compactText.length / normalText.length) * 100))
      : 0;

  return {
    normal: { mode: 'normal', text: normalText, charCount: normalText.length },
    compact: { mode: 'compact', text: compactText, charCount: compactText.length },
    savedPercent,
  };
}
