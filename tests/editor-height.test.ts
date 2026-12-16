import { describe, expect, it } from 'vitest';
import {
  EDITOR_CONTENT_VERTICAL_PADDING,
  EDITOR_MIN_HEIGHT,
} from '../core/constants';
import {
  clampContentHeightToMaxCapsule,
  computeCapsuleHeight,
  computeMaxCapsuleHeight,
} from '../entrypoints/content/editor/height';
import { computeAnchoredPosition } from '../entrypoints/content/editor/positioning';

describe('编辑器最大高度与内部滚动策略', () => {
  it('最大高度按视口高度 42.5% 计算，且不低于最小高度', () => {
    expect(computeMaxCapsuleHeight(800)).toBe(340);
    expect(computeMaxCapsuleHeight(1000)).toBe(425);
    expect(computeMaxCapsuleHeight(802)).toBe(341);
    // 视口极矮时不小于最小高度，保证输入框仍可用
    expect(computeMaxCapsuleHeight(80)).toBe(EDITOR_MIN_HEIGHT);
    expect(computeMaxCapsuleHeight(0)).toBe(EDITOR_MIN_HEIGHT);
    expect(computeMaxCapsuleHeight(Number.NaN)).toBe(EDITOR_MIN_HEIGHT);
  });

  it('窗口高度随内容增长，并在达到最大高度后保持稳定', () => {
    // 单行内容不足最小高度时使用最小高度
    expect(computeCapsuleHeight(0, 800)).toBe(EDITOR_MIN_HEIGHT);
    // 内容高度 + 外层垂直 padding
    expect(computeCapsuleHeight(200, 800)).toBe(200 + EDITOR_CONTENT_VERTICAL_PADDING);
    // 超过最大高度后固定在上限，不再继续增高
    const maxHeight = computeMaxCapsuleHeight(800);
    expect(computeCapsuleHeight(700, 800)).toBe(maxHeight);
    expect(computeCapsuleHeight(2000, 800)).toBe(maxHeight);
  });

  it('高度上报值在超过上限后被收敛，避免继续换行触发窗口高度抖动', () => {
    const maxHeight = computeMaxCapsuleHeight(800);
    const maxReported = maxHeight - EDITOR_CONTENT_VERTICAL_PADDING;

    expect(clampContentHeightToMaxCapsule(320, maxHeight)).toBe(320);
    // 达到上限后，自然内容再增长，上报值保持不变
    expect(clampContentHeightToMaxCapsule(maxReported - 10, maxHeight)).toBe(maxReported - 10);
    expect(clampContentHeightToMaxCapsule(maxReported, maxHeight)).toBe(maxReported);
    expect(clampContentHeightToMaxCapsule(maxReported + 500, maxHeight)).toBe(maxReported);
    // 负值/非法值归零
    expect(clampContentHeightToMaxCapsule(-10, maxHeight)).toBe(0);
    expect(clampContentHeightToMaxCapsule(Number.NaN, maxHeight)).toBe(0);
  });

  it('达到最大高度后仍能正确锚定到所选元素上方或下方', () => {
    const height = computeMaxCapsuleHeight(800);
    const geometry = {
      width: 360,
      height,
      viewportWidth: 1280,
      viewportHeight: 800,
    };
    const below = computeAnchoredPosition(
      { left: 500, top: 20, bottom: 60, width: 200, height: 40 },
      geometry,
    );
    expect(below.placement).toBe('below');
    expect(below.top).toBe(70);

    const above = computeAnchoredPosition(
      { left: 500, top: 700, bottom: 740, width: 200, height: 40 },
      geometry,
    );
    expect(above.placement).toBe('above');
    expect(above.bottom).toBe(800 - (700 - 10));
  });
});
