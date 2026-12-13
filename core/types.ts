import type { JSONContent } from '@tiptap/core';

/** 插件运行状态 */
export type AppMode = 'hidden' | 'editing' | 'selecting';

/**
 * 从网页元素中提取的快照。
 * 所有字段均为纯数据，可直接 JSON 序列化后持久化。
 */
export interface ElementSnapshot {
  /** 每次插入时生成的唯一 ID */
  id: string;
  /** 小写标签名，例如 button、div */
  tagName: string;
  /** 元素的 id 属性，没有则为空字符串 */
  elementId: string;
  /** 规范化后的 class 字符串（兼容 SVG） */
  className: string;
  /** 元素文本，已截断 */
  text: string;
  /** 生成的 CSS 选择器 */
  selector: string;
  /** 元素 outerHTML，已按长度和深度截断 */
  html: string;
  /** 关键样式，CSS 属性名 -> 计算值 */
  styles: Record<string, string>;
  /** 父元素简要描述 */
  parentInfo: string;
  pageUrl: string;
  pageTitle: string;
  timestamp: number;
}

/** 编辑器内容块（结构化模型） */
export type PromptBlock =
  | { type: 'element'; id: string; snapshot: ElementSnapshot }
  | { type: 'text'; content: string };

/** 编辑器窗口的位置尺寸状态 */
export interface EditorWindowState {
  width: number;
  height: number;
  collapsed: boolean;
  /** null 表示使用默认的底部居中对齐 */
  position: { left: number; top: number } | null;
}

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastMessage {
  message: string;
  tone: ToastTone;
}

/** 持久化到 storage 的编辑器内容 */
export interface StoredEditorContent {
  doc: JSONContent;
  updatedAt: number;
}

/** 进入元素选择模式的快捷键配置 */
export interface ShortcutConfig {
  /** KeyboardEvent.code，例如 KeyX、Digit1、F8 */
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

/** background 与 popup / content script 之间的命令 */
export type ExtensionCommand =
  | 'open'
  | 'close'
  | 'toggle'
  | 'toggle-picking'
  | 'start-picking'
  | 'stop-picking'
  | 'clear'
  | 'get-state'
  | 'prepare-copy'
  | 'complete-copy';

export type CommandErrorCode =
  | 'no-active-tab'
  | 'unsupported-page'
  | 'no-response'
  | 'editor-closed'
  | 'editor-not-ready'
  | 'empty-content';

export interface CommandMessage {
  type: 'vpb:command';
  command: ExtensionCommand;
}

export interface CommandResponse {
  ok: boolean;
  error?: string;
  errorCode?: CommandErrorCode;
  mode?: AppMode;
  /** prepare-copy 返回的待复制文本（包含页面路径前缀） */
  copyText?: string;
  /** prepare-copy 返回的提示词正文字数 */
  charCount?: number;
}
