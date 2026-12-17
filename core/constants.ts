import type { EditorWindowState } from './types';

export const PRODUCT_NAME = 'bozz-selector';

/** 编辑器默认尺寸（px）：宽敞正文输入区 + 紧凑底部工具栏 */
export const EDITOR_DEFAULT_WIDTH = 360;
export const EDITOR_DEFAULT_HEIGHT = 102;
/** 固定圆角（px）：矩形外观，不随高度变化 */
export const EDITOR_CORNER_RADIUS = 12;
/** 折叠后的窗口高度（px，保留常量以兼容旧存储结构） */
export const EDITOR_COLLAPSED_HEIGHT = 44;
/** 编辑器最小高度（px，含顶部拖动栏、正文输入区与底部工具栏） */
export const EDITOR_MIN_HEIGHT = 102;
/** 编辑器窗口最大高度占视口高度的比例（含拖动栏、正文与工具栏），超出后正文区域内部滚动 */
export const EDITOR_MAX_VIEWPORT_RATIO = 0.425;
/** 顶部拖动栏（14px）与外框上下边框（2px）总和（px），用于动态高度计算 */
export const EDITOR_CONTENT_VERTICAL_PADDING = 16;
/** 悬浮状态条高度（px） */
export const EDITOR_STATUS_STRIP_HEIGHT = 24;
/** 距离视口底部的默认距离（px） */
export const EDITOR_BOTTOM_OFFSET = 20;
/** 编辑器与视口边缘的安全边距（px） */
export const EDITOR_VIEWPORT_MARGIN = 12;
/** 锚定到所选元素下方时的间距（px） */
export const EDITOR_ANCHOR_GAP_BELOW = 10;
/** 锚定到所选元素上方时的间距（px） */
export const EDITOR_ANCHOR_GAP_ABOVE = 10;
/** 锚定定位时与视口边缘的最小距离（px） */
export const EDITOR_ANCHOR_VIEWPORT_MARGIN = 8;

/** 插件 UI 最高层级 */
export const UI_Z_INDEX = 2147483647;
/** 元素高亮层层级（低于 UI，避免遮挡编辑器交互） */
export const HIGHLIGHT_Z_INDEX = 2147483646;

/** 单个元素 HTML 最大字符数 */
export const HTML_MAX_LENGTH = 3000;
/** HTML 提取的最大 DOM 深度 */
export const HTML_MAX_DEPTH = 6;
/** 元素文本最大字符数 */
export const TEXT_MAX_LENGTH = 500;
/** 导出提示词的最大长度 */
export const MAX_PROMPT_LENGTH = 60000;

/** 范围选择模式的最小拖拽位移（px）：低于该值视为误点，不触发框选 */
export const AREA_SELECT_DRAG_THRESHOLD = 4;
/** 范围选择拖拽时触发边缘自动滚动的视口边缘感应区（px） */
export const AREA_SELECT_AUTOSCROLL_EDGE = 48;
/** 边缘自动滚动的最小速度（px/帧） */
export const AREA_SELECT_AUTOSCROLL_MIN_SPEED = 4;
/** 边缘自动滚动的最大速度（px/帧） */
export const AREA_SELECT_AUTOSCROLL_MAX_SPEED = 22;

/** 元素截图四周额外包含的上下文边距（px） */
export const SCREENSHOT_PADDING_PX = 24;
/** 保存到输入框的截图缩略图最大尺寸（px） */
export const SCREENSHOT_THUMBNAIL_MAX_WIDTH = 320;
export const SCREENSHOT_THUMBNAIL_MAX_HEIGHT = 240;

/** 编辑器内容保存防抖（ms） */
export const SAVE_DEBOUNCE_MS = 400;
/** 窗口状态保存防抖（ms） */
export const WINDOW_SAVE_DEBOUNCE_MS = 300;

/**
 * 零宽空格：插入元素标签后紧跟的文本锚点。
 * 输入法组合需要光标位于文本节点内才能正确替换拼音；
 * 该字符不可见，导出和字数统计时会被过滤。
 */
export const ZERO_WIDTH_SPACE = '​';

/**
 * 标签删除事务的 meta 键：用户主动点击元素标签、页面路径标签或截图缩略图上的叉号时写入，
 * ImeAnchor 的输入法防覆盖卫士识别到该标记后放行删除，不再把被删标签恢复回来。
 */
export const TAG_DELETE_META = 'vpbTagDelete';

/**
 * 选完元素后守护原生光标的时间窗口（ms）。
 * 输入框从隐藏变为可见并被程序化聚焦时，Chrome 可能把 contenteditable 的
 * 原生光标重置到段落开头；窗口内监听到该重置就把光标恢复到最后一个标签之后。
 * 用户主动点击输入框后立即停止守护，不会影响主动定位光标。
 */
export const CARET_GUARD_WINDOW_MS = 800;

export const DEFAULT_WINDOW_STATE: EditorWindowState = {
  width: EDITOR_DEFAULT_WIDTH,
  height: EDITOR_DEFAULT_HEIGHT,
  collapsed: false,
  position: null,
};

/** 编辑器内部元素使用的 data 属性，用于事件隔离判断 */
export const PLUGIN_HOST_TAG = 'visual-prompt-builder-root';
