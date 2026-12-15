import { describe, expect, it } from 'vitest';
import { computeAnchoredPosition } from '../entrypoints/content/editor/positioning';

const geometry = {
  width: 480,
  height: 64,
  viewportWidth: 1280,
  viewportHeight: 800,
};

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, bottom: top + height, width, height };
}

describe('computeAnchoredPosition', () => {
  it('优先放在元素下方，并水平居中', () => {
    const result = computeAnchoredPosition(rect(500, 100, 200, 40), geometry);
    expect(result.placement).toBe('below');
    expect(result.top).toBe(150); // 100 + 40 + 10
    expect(result.bottom).toBeUndefined();
    expect(result.left).toBe(360); // 500 + 100 - 240
  });

  it('下方空间不足时翻转到元素上方，并使用 bottom 定位', () => {
    const result = computeAnchoredPosition(rect(500, 725, 200, 40), geometry);
    expect(result.placement).toBe('above');
    expect(result.top).toBeUndefined();
    expect(result.bottom).toBe(85); // 800 - (725 - 10)
  });

  it('水平位置夹紧在视口内', () => {
    expect(computeAnchoredPosition(rect(-50, 100, 100, 40), geometry).left).toBe(8);
    expect(computeAnchoredPosition(rect(1180, 100, 100, 40), geometry).left).toBe(792);
  });

  it('上下都放不下时夹紧到视口内', () => {
    const result = computeAnchoredPosition(rect(100, 5, 200, 790), geometry);
    expect(result.placement).toBe('below');
    expect(result.top).toBe(728); // 800 - 64 - 8
  });

  it('高度包含路径行时，原本能放在下方的输入框会翻转或夹紧到视口内', () => {
    // 元素下方可用 680..792：仅编辑器高度 110 能放下，加入路径行后的 120 必须翻转
    const target = rect(500, 630, 200, 40);
    const fitsBelow = computeAnchoredPosition(target, {
      width: 320,
      height: 110,
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(fitsBelow.placement).toBe('below');
    expect(fitsBelow.top).toBe(680);

    const withPathRow = computeAnchoredPosition(target, {
      width: 320,
      height: 120,
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(withPathRow.placement).toBe('above');
    expect(withPathRow.bottom).toBe(180);
  });

  it('视口很窄时缩小可用宽度', () => {
    const result = computeAnchoredPosition(rect(10, 10, 20, 20), {
      width: 480,
      height: 64,
      viewportWidth: 320,
      viewportHeight: 800,
    });
    expect(result.left).toBe(8);
    expect(result.placement).toBe('below');
  });
});
