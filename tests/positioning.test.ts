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
    expect(result.top).toBe(172); // 100 + 40 + 32
    expect(result.bottom).toBeUndefined();
    expect(result.left).toBe(360); // 500 + 100 - 240
  });

  it('下方空间不足时翻转到元素上方，并使用 bottom 定位', () => {
    const result = computeAnchoredPosition(rect(500, 710, 200, 40), geometry);
    expect(result.placement).toBe('above');
    expect(result.top).toBeUndefined();
    expect(result.bottom).toBe(102); // 800 - (710 - 12)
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
