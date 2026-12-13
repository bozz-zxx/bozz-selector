/**
 * 统一的斜体双线 Z 品牌 SVG 组件。
 * 供 Popup 标题栏、设置页标题栏与悬浮输入框左侧选择按钮共同复用，保持视觉完全一致。
 */
export const BRAND_Z_PATH =
  'M4.8 4.6H19.2L11.38 17.75H19.2V19.4H4.8L12.62 6.25H4.8V4.6ZM14.07 6.25H16.77L9.93 17.75H7.23L14.07 6.25Z';

export const BRAND_Z_TRANSFORM = 'translate(12 12) skewX(-12) translate(-12 -12)';

/** 纯斜体双线 Z 图标（颜色跟随 currentColor，适合放入按钮内自动适配黑白反转） */
export function BrandZMark({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="2.5 3.2 19 17.6"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <g transform={BRAND_Z_TRANSFORM}>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d={BRAND_Z_PATH}
          fill="currentColor"
        />
      </g>
    </svg>
  );
}

/** 完整品牌徽标（白底浅灰圆角细边 + 黑色斜体双线 Z，与浏览器扩展图标一致） */
export function BrandLogoBadge({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="0.42"
        y="0.42"
        width="23.16"
        height="23.16"
        rx="4.8"
        fill="#FFFFFF"
        stroke="#CFD9DE"
        strokeWidth="0.85"
      />
      <g transform={BRAND_Z_TRANSFORM}>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d={BRAND_Z_PATH}
          fill="#000000"
        />
      </g>
    </svg>
  );
}
