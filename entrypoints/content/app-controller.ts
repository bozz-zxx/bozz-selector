import type { Editor, JSONContent } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import {
  copyImageToClipboard,
  copyTextToClipboard,
  type ClipboardImageSource,
} from '../../core/clipboard';
import { CARET_GUARD_WINDOW_MS, ZERO_WIDTH_SPACE } from '../../core/constants';
import { DEFAULT_COPY_MODE, normalizeCopyMode } from '../../core/copy-mode';
import { DEFAULT_AREA_SELECT_SCOPE, normalizeAreaSelectScope } from '../../core/area-select-scope';
import { buildCopyText, buildPromptText, hasPagePathTag } from '../../core/prompt-builder';
import {
  DEFAULT_AREA_SHORTCUT,
  DEFAULT_CLEAR_SHORTCUT,
  DEFAULT_PANEL_SHORTCUT,
  DEFAULT_SCREENSHOT_SHORTCUT,
  DEFAULT_SHORTCUT,
  matchesShortcut,
  normalizeShortcut,
} from '../../core/shortcut';
import type {
  AppMode,
  AreaSelectScope,
  CommandResponse,
  CopyMode,
  ElementSnapshot,
  ExtensionCommand,
  ScreenshotSnapshot,
  ShortcutConfig,
  ToastMessage,
  ToastTone,
} from '../../core/types';
import { createLogger, describeElement, describeError } from '../../core/logger';
import { createId } from '../../core/utils';
import { extractElementSnapshot } from './extractor/dom-extractor';
import { ElementPicker, type ElementPickOptions } from './picker/element-picker';
import { AreaPicker } from './picker/area-picker';
import type { SelectionRect } from './picker/area-selection';
import { SelectedOverlayLayer } from './picker/selected-overlay';
import {
  captureElementScreenshot,
  type ScreenshotCaptureResult,
} from './screenshot/capture';

/** 可替换的选择器接口，便于单元测试注入 stub */
export interface PickerLike {
  start(): void;
  stop(): void;
  destroy(): void;
  readonly isActive?: boolean;
}

/** 可替换的已选元素蒙版接口，便于单元测试注入 stub */
export interface SelectedOverlayLike {
  update(elements: Iterable<Element>, visible: boolean): void;
  destroy(): void;
}

/** 可替换的范围选择器接口，便于单元测试注入 stub */
export interface AreaPickerLike {
  start(): void;
  stop(): void;
  destroy(): void;
  readonly isActive?: boolean;
}

/** 最近一次选中元素在视口中的位置，供编辑器自动定位 */
export interface PickAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export type PrepareCopyResult =
  | {
      ok: true;
      promptText: string;
      copyText: string;
      charCount: number;
    }
  | {
      ok: false;
      errorCode: 'editor-closed' | 'editor-not-ready' | 'empty-content';
      error: string;
    };

export type CopyPromptResult =
  | {
      ok: true;
      charCount: number;
    }
  | {
      ok: false;
      errorCode: 'editor-closed' | 'editor-not-ready' | 'empty-content' | 'clipboard-failed';
      error: string;
    };

export interface AppControllerOptions {
  picker?: PickerLike;
  /** 范围选择器实现，便于单元测试注入 stub */
  areaPicker?: AreaPickerLike;
  /** 已选元素的半透明蒙版层实现，便于单元测试注入 */
  selectedOverlay?: SelectedOverlayLike;
  /** 进入元素选择模式的快捷键，缺省使用 Alt + Shift + X */
  shortcut?: ShortcutConfig;
  /** 进入范围选择（拖拽框选）模式的快捷键，缺省使用 Alt + Shift + Z */
  areaShortcut?: ShortcutConfig;
  /** 清空输入框的快捷键，缺省使用 Alt + Shift + C */
  clearShortcut?: ShortcutConfig;
  /** 保存上一个选中元素截图的快捷键，缺省使用 Alt + Shift + S */
  screenshotShortcut?: ShortcutConfig;
  /** 呼出/收起输入框面板的快捷键，缺省使用 Alt + Shift + E */
  panelShortcut?: ShortcutConfig;
  /** 复制模式，缺省使用简洁模式 */
  copyMode?: CopyMode;
  /** 范围选择层级策略，缺省仅包含父元素 */
  areaSelectScope?: AreaSelectScope;
  /** 剪贴板写入实现，便于单元测试注入 */
  copyText?: (text: string) => Promise<boolean>;
  /** 剪贴板图片写入实现，便于单元测试注入 */
  copyImage?: (source: ClipboardImageSource) => Promise<boolean>;
  /** 获取当前页面路径（含 query），便于单元测试注入 */
  getPagePath?: () => string;
  /** 元素截图实现，便于单元测试注入 */
  captureScreenshot?: (
    element: Element,
    options: { pluginRoot?: Element | null },
  ) => Promise<ScreenshotCaptureResult>;
}

const logger = createLogger('controller');

/** 计算框选结果在视口中的联合包围盒，供输入框锚定定位；无效时回退到选区矩形 */
function computeAreaAnchor(elements: Element[], fallback: SelectionRect): PickAnchor {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  let found = false;

  for (const element of elements) {
    if (!element.isConnected) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    found = true;
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }

  if (!found) {
    return {
      left: fallback.left,
      top: fallback.top,
      right: fallback.right,
      bottom: fallback.bottom,
      width: Math.max(fallback.right - fallback.left, 0),
      height: Math.max(fallback.bottom - fallback.top, 0),
    };
  }

  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** 段落开头是否为第一个行内标签（此时「光标在文档开头」等于「光标跑到第一个标签之前」） */
function startsWithTagNode(editor: Editor): boolean {
  const firstBlock = editor.state.doc.firstChild;
  const firstInline = firstBlock?.firstChild;
  const name = firstInline?.type.name;
  return name === 'elementBlock' || name === 'pagePathTag' || name === 'screenshotBlock';
}

/**
 * 插件在单个标签页中的状态控制器。
 * 负责 AppMode 状态机、元素选择器生命周期、快捷键以及编辑器实例的桥接。
 */
export class AppController {
  private modeValue: AppMode = 'hidden';
  /** 悬浮输入框当前是否可见：从 hidden 直接进入选择模式时先隐藏，选中元素后再在元素下方展开 */
  private editorVisibleValue = false;
  private readonly listeners = new Set<() => void>();
  private readonly toastListeners = new Set<(toast: ToastMessage) => void>();
  private readonly anchorListeners = new Set<(anchor: PickAnchor) => void>();
  /** 当前仍存在于编辑器中的 blockId -> 页面元素映射 */
  private readonly selectedElements = new Map<string, Element>();
  /** 本标签页内曾选过的 blockId -> 页面元素缓存，用于撤销删除标签时恢复蒙版 */
  private readonly knownElements = new Map<string, Element>();
  /** 最近一次选中的页面元素，供「保存元素截图」按钮与快捷键使用 */
  private lastPickedElement: Element | null = null;
  private capturingScreenshot = false;
  private editor: Editor | null = null;
  private pluginHost: Element | null = null;
  private shortcut: ShortcutConfig;
  private areaShortcut: ShortcutConfig;
  private clearShortcut: ShortcutConfig;
  private screenshotShortcut: ShortcutConfig;
  private panelShortcut: ShortcutConfig;
  private copyMode: CopyMode = DEFAULT_COPY_MODE;
  private areaSelectScope: AreaSelectScope = DEFAULT_AREA_SELECT_SCOPE;
  private readonly picker: PickerLike;
  private readonly areaPicker: AreaPickerLike;
  private readonly selectedOverlay: SelectedOverlayLike;
  private readonly copyText: (text: string) => Promise<boolean>;
  private readonly copyImage: (source: ClipboardImageSource) => Promise<boolean>;
  private readonly getPagePath: () => string;
  private readonly captureScreenshot: (
    element: Element,
    options: { pluginRoot?: Element | null },
  ) => Promise<ScreenshotCaptureResult>;
  private readonly keydownHandler: (event: KeyboardEvent) => void;
  /** 光标守护窗口截止时间（ms）：窗口内发现原生光标被重置到段落开头就主动纠正 */
  private caretGuardUntil = 0;
  /** 开启光标守护时的编辑器实例，用于确认守护目标没有变化 */
  private caretGuardEditor: Editor | null = null;

  constructor(options: AppControllerOptions = {}) {
    this.shortcut = normalizeShortcut(options.shortcut ?? DEFAULT_SHORTCUT, DEFAULT_SHORTCUT);
    this.areaShortcut = normalizeShortcut(
      options.areaShortcut ?? DEFAULT_AREA_SHORTCUT,
      DEFAULT_AREA_SHORTCUT,
    );
    this.clearShortcut = normalizeShortcut(
      options.clearShortcut ?? DEFAULT_CLEAR_SHORTCUT,
      DEFAULT_CLEAR_SHORTCUT,
    );
    this.screenshotShortcut = normalizeShortcut(
      options.screenshotShortcut ?? DEFAULT_SCREENSHOT_SHORTCUT,
      DEFAULT_SCREENSHOT_SHORTCUT,
    );
    this.panelShortcut = normalizeShortcut(
      options.panelShortcut ?? DEFAULT_PANEL_SHORTCUT,
      DEFAULT_PANEL_SHORTCUT,
    );
    this.copyMode = normalizeCopyMode(options.copyMode);
    this.areaSelectScope = normalizeAreaSelectScope(
      options.areaSelectScope ?? DEFAULT_AREA_SELECT_SCOPE,
    );
    this.copyText = options.copyText ?? copyTextToClipboard;
    this.copyImage = options.copyImage ?? copyImageToClipboard;
    this.getPagePath = options.getPagePath ?? (() => `${location.pathname}${location.search}`);
    this.captureScreenshot = options.captureScreenshot ?? captureElementScreenshot;
    this.selectedOverlay =
      options.selectedOverlay ??
      new SelectedOverlayLayer(document, {
        onElementsDisconnected: (elements) => this.handleElementsDisconnected(elements),
      });
    this.picker =
      options.picker ??
      new ElementPicker({
        getPluginRoot: () => this.pluginHost,
        isElementSelected: (element) => this.isElementSelected(element),
        onAlreadySelected: () => this.emitToast('该元素已选择，无法重复选择', 'info'),
        onPick: (element, pickOptions) => this.handleElementPicked(element, pickOptions),
        onCancel: () => this.stopPicking(),
      });
    this.areaPicker =
      options.areaPicker ??
      new AreaPicker({
        getPluginRoot: () => this.pluginHost,
        isElementSelected: (element) => this.isElementSelected(element),
        getScope: () => this.areaSelectScope,
        onSelect: (elements, rect) => this.handleAreaSelected(elements, rect),
        onCancel: () => this.stopAreaSelecting(),
      });
    this.keydownHandler = this.handleKeyDown;
    logger.log('controller 初始化', {
      shortcut: this.shortcut,
      areaShortcut: this.areaShortcut,
      clearShortcut: this.clearShortcut,
      screenshotShortcut: this.screenshotShortcut,
      panelShortcut: this.panelShortcut,
      copyMode: this.copyMode,
      areaSelectScope: this.areaSelectScope,
      customPicker: Boolean(options.picker),
    });
    document.addEventListener('keydown', this.keydownHandler, true);
    // 守护「程序化聚焦时浏览器把原生光标重置到段落开头」这一路径：
    // 选完元素后在窗口内监听原生选区变化，一旦光标被重置就恢复到最后一个标签之后。
    document.addEventListener('selectionchange', this.handleSelectionChange, true);
    document.addEventListener('pointerdown', this.handlePointerDown, true);
  }

  get mode(): AppMode {
    return this.modeValue;
  }

  get editorVisible(): boolean {
    return this.editorVisibleValue;
  }

  /** 判断某个页面元素当前是否已被选择（存在于编辑器内容中） */
  isElementSelected(element: Element): boolean {
    for (const [blockId, selected] of this.selectedElements.entries()) {
      if (!selected.isConnected) {
        this.selectedElements.delete(blockId);
        continue;
      }
      if (selected === element) return true;
    }
    return false;
  }

  /** 根据编辑器当前文档中的元素块 ID 同步已选元素集合、截图目标与页面蒙版 */
  syncSelectedBlocks(blockIds: Iterable<string>): void {
    const activeIds = new Set(blockIds);
    this.selectedElements.clear();
    let lastRemaining: Element | null = null;
    let lastPickedStillSelected = false;
    for (const blockId of activeIds) {
      const element = this.knownElements.get(blockId);
      if (element && element.isConnected) {
        this.selectedElements.set(blockId, element);
        lastRemaining = element;
        if (element === this.lastPickedElement) {
          lastPickedStillSelected = true;
        }
      }
    }
    const nextLastPicked = lastPickedStillSelected ? this.lastPickedElement : lastRemaining;
    const screenshotTargetChanged = this.lastPickedElement !== nextLastPicked;
    if (screenshotTargetChanged) {
      this.lastPickedElement = nextLastPicked;
    }
    logger.log('syncSelectedBlocks', {
      activeBlockIds: activeIds.size,
      selectedElements: this.selectedElements.size,
      knownElements: this.knownElements.size,
      screenshotTargetChanged,
      mode: this.modeValue,
    });
    this.refreshSelectedOverlay();
    if (screenshotTargetChanged) {
      this.emit();
    }
  }

  /** 更新元素选择快捷键配置；设置页保存后由 content script 通过 storage 变化调用 */
  setShortcut(shortcut: ShortcutConfig): void {
    this.shortcut = normalizeShortcut(shortcut, DEFAULT_SHORTCUT);
    logger.log('setShortcut', { shortcut: this.shortcut });
  }

  /** 更新范围选择快捷键配置；设置页保存后由 content script 通过 storage 变化调用 */
  setAreaShortcut(shortcut: ShortcutConfig): void {
    this.areaShortcut = normalizeShortcut(shortcut, DEFAULT_AREA_SHORTCUT);
    logger.log('setAreaShortcut', { areaShortcut: this.areaShortcut });
  }

  /** 更新清空输入框快捷键配置 */
  setClearShortcut(shortcut: ShortcutConfig): void {
    this.clearShortcut = normalizeShortcut(shortcut, DEFAULT_CLEAR_SHORTCUT);
    logger.log('setClearShortcut', { clearShortcut: this.clearShortcut });
  }

  /** 更新保存元素截图快捷键配置 */
  setScreenshotShortcut(shortcut: ShortcutConfig): void {
    this.screenshotShortcut = normalizeShortcut(shortcut, DEFAULT_SCREENSHOT_SHORTCUT);
    logger.log('setScreenshotShortcut', { screenshotShortcut: this.screenshotShortcut });
  }

  /** 更新呼出/收起输入框面板快捷键配置 */
  setPanelShortcut(shortcut: ShortcutConfig): void {
    this.panelShortcut = normalizeShortcut(shortcut, DEFAULT_PANEL_SHORTCUT);
    logger.log('setPanelShortcut', { panelShortcut: this.panelShortcut });
  }

  /** 更新复制模式；设置页保存后由 content script 通过 storage 变化调用 */
  setCopyMode(copyMode: CopyMode): void {
    this.copyMode = normalizeCopyMode(copyMode);
    logger.log('setCopyMode', { copyMode: this.copyMode });
  }

  getCopyMode(): CopyMode {
    return this.copyMode;
  }

  /** 更新范围选择层级策略；设置页保存后由 content script 通过 storage 变化调用 */
  setAreaSelectScope(scope: AreaSelectScope): void {
    this.areaSelectScope = normalizeAreaSelectScope(scope);
    logger.log('setAreaSelectScope', { areaSelectScope: this.areaSelectScope });
  }

  getAreaSelectScope(): AreaSelectScope {
    return this.areaSelectScope;
  }

  /** 当前页面路径（与复制内容开头的页面路径保持同一口径：pathname + search） */
  getCurrentPagePath(): string {
    return this.getPagePath();
  }

  /** 供 useSyncExternalStore 使用，引用保持稳定 */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getModeSnapshot = (): AppMode => this.modeValue;

  getEditorVisibleSnapshot = (): boolean => this.editorVisibleValue;

  /** 是否存在可用于截图的最近选中元素（按钮状态与快照） */
  hasScreenshotTarget(): boolean {
    return Boolean(this.lastPickedElement?.isConnected);
  }

  getHasScreenshotTargetSnapshot = (): boolean => this.hasScreenshotTarget();

  onToast = (listener: (toast: ToastMessage) => void): (() => void) => {
    this.toastListeners.add(listener);
    return () => {
      this.toastListeners.delete(listener);
    };
  };

  /** 订阅"选中元素"事件，编辑器据此把自己定位到该元素下方 */
  onPickAnchor = (listener: (anchor: PickAnchor) => void): (() => void) => {
    this.anchorListeners.add(listener);
    return () => {
      this.anchorListeners.delete(listener);
    };
  };

  attachPluginHost(host: Element | null): void {
    this.pluginHost = host;
    logger.log('attachPluginHost', { host: describeElement(host) });
  }

  attachEditor(editor: Editor): void {
    this.editor = editor;
    logger.log('attachEditor', {
      docSize: editor.state?.doc?.content?.size ?? null,
      mode: this.modeValue,
      editorVisible: this.editorVisibleValue,
    });
  }

  detachEditor(editor: Editor): void {
    const matched = this.editor === editor;
    if (matched) this.editor = null;
    logger.log('detachEditor', { matched, mode: this.modeValue });
  }

  setMode(mode: AppMode): void {
    if (mode === this.modeValue) return;
    const previousMode = this.modeValue;
    logger.log('setMode', {
      from: previousMode,
      to: mode,
      editorVisibleBefore: this.editorVisibleValue,
      editorReady: Boolean(this.editor && !this.editor.isDestroyed),
    });
    this.modeValue = mode;

    const selecting = mode === 'selecting';
    const areaSelecting = mode === 'area-selecting';

    // 两种选择模式互斥：先停掉不再使用的选择器，再启动目标选择器，
    // 确保光标与叠加层的恢复/应用顺序正确（目标选择器最后设置光标）。
    if (!selecting) this.picker.stop();
    if (!areaSelecting) this.areaPicker.stop();

    if (selecting || areaSelecting) {
      // 从 hidden 直接开始选择时不预先弹出输入框，选中元素后再展开；
      // 若输入框原本处于打开状态（editing），则保持可见方便继续补充元素。
      this.editorVisibleValue = previousMode !== 'hidden' && this.editorVisibleValue;
      if (selecting) {
        this.picker.start();
      } else {
        this.areaPicker.start();
      }
      if (this.editorVisibleValue) {
        // 输入框已可见时保持编辑器焦点，方便多选间隙随时打字
        this.focusEditorSoon();
      }
    } else if (mode === 'editing') {
      this.editorVisibleValue = true;
      // 打开编辑器或退出选择模式后，输入框自动获取焦点
      this.focusEditorSoon();
    } else {
      this.editorVisibleValue = false;
      // 输入框已隐藏，光标守护失去意义
      this.stopCaretGuard();
    }
    logger.log('setMode 完成', {
      mode: this.modeValue,
      editorVisible: this.editorVisibleValue,
      selecting,
      areaSelecting,
    });
    this.refreshSelectedOverlay();
    this.emit();
  }

  open(): void {
    logger.log('open', { mode: this.modeValue, editorVisible: this.editorVisibleValue });
    if (this.modeValue === 'hidden') {
      this.setMode('editing');
    } else {
      if (!this.editorVisibleValue) {
        this.editorVisibleValue = true;
        this.emit();
      }
      this.focusEditorSoon();
    }
  }

  close(): void {
    this.setMode('hidden');
  }

  toggle(): void {
    logger.log('toggle', { mode: this.modeValue });
    this.setMode(this.modeValue === 'hidden' ? 'editing' : 'hidden');
  }

  /**
   * 呼出/收起输入框面板快捷键：
   * 输入框隐藏时显示并聚焦（进入普通编辑态，不进入选择模式）；
   * 输入框已显示时收起，若处于选择/范围选择态则同时退出。
   */
  togglePanel(): void {
    logger.log('togglePanel', {
      mode: this.modeValue,
      editorVisible: this.editorVisibleValue,
    });
    if (this.editorVisibleValue) {
      this.close();
      return;
    }
    if (this.modeValue === 'editing') {
      // 理论上 editing 模式输入框必可见；这里兜底恢复可见并聚焦
      this.editorVisibleValue = true;
      this.emit();
      this.focusEditorSoon();
      return;
    }
    // hidden / selecting / area-selecting 且输入框隐藏：切到普通编辑态并显示
    this.setMode('editing');
  }

  togglePicking(): void {
    logger.log('togglePicking', { mode: this.modeValue });
    if (this.modeValue === 'selecting') {
      this.stopPicking();
      return;
    }
    // editing 时进入单选；area-selecting 时与区域模式互斥，直接切换到单选
    if (this.modeValue === 'editing' || this.modeValue === 'area-selecting') {
      this.startPicking();
    }
  }

  startPicking(): void {
    logger.log('startPicking', { mode: this.modeValue });
    this.setMode('selecting');
  }

  stopPicking(): void {
    logger.log('stopPicking', { mode: this.modeValue, editorVisible: this.editorVisibleValue });
    if (this.modeValue !== 'selecting') return;
    // 若进入选择模式前输入框是隐藏的且本次未选中任何元素，退出选择时回到 hidden
    this.setMode(this.editorVisibleValue ? 'editing' : 'hidden');
  }

  toggleAreaSelecting(): void {
    logger.log('toggleAreaSelecting', { mode: this.modeValue });
    if (this.modeValue === 'area-selecting') {
      this.stopAreaSelecting();
      return;
    }
    this.startAreaSelecting();
  }

  startAreaSelecting(): void {
    logger.log('startAreaSelecting', { mode: this.modeValue });
    this.setMode('area-selecting');
  }

  stopAreaSelecting(): void {
    logger.log('stopAreaSelecting', { mode: this.modeValue, editorVisible: this.editorVisibleValue });
    if (this.modeValue !== 'area-selecting') return;
    // 若进入范围选择模式前输入框是隐藏的且本次未选中任何元素，退出时回到 hidden
    this.setMode(this.editorVisibleValue ? 'editing' : 'hidden');
  }

  clear(): void {
    if (!this.editor || this.editor.isDestroyed) {
      logger.warn('clear 跳过：编辑器未就绪', {
        mode: this.modeValue,
        hasEditor: Boolean(this.editor),
      });
      return;
    }
    const beforeSize = this.editor.state?.doc?.content?.size ?? null;
    logger.log('clear 开始', {
      mode: this.modeValue,
      docSize: beforeSize,
      selectedElements: this.selectedElements.size,
    });
    this.editor.chain().focus().clearContent(true).run();
    this.selectedElements.clear();
    const screenshotTargetChanged = this.lastPickedElement !== null;
    this.lastPickedElement = null;
    this.refreshSelectedOverlay();
    if (screenshotTargetChanged) {
      this.emit();
    }
    logger.log('clear 完成', {
      docSize: this.editor.state?.doc?.content?.size ?? null,
      selectedElements: this.selectedElements.size,
    });
    this.emitToast('已清空编辑器，可使用 Ctrl+Z 撤销', 'success');
  }

  /**
   * 校验编辑器状态并构建带页面路径前缀的待复制提示词。
   * 供悬浮编辑器内复制与 popup 远程复制共同复用，保证规则完全一致。
   */
  prepareCopy(): PrepareCopyResult {
    logger.log('prepareCopy 开始', {
      mode: this.modeValue,
      hasEditor: Boolean(this.editor && !this.editor.isDestroyed),
      copyMode: this.copyMode,
    });
    if (this.modeValue === 'hidden') {
      logger.log('prepareCopy 失败：editor-closed');
      return {
        ok: false,
        errorCode: 'editor-closed',
        error: '当前页面未打开编辑器',
      };
    }

    const editor = this.editor;
    if (!editor || editor.isDestroyed) {
      logger.log('prepareCopy 失败：editor-not-ready');
      return {
        ok: false,
        errorCode: 'editor-not-ready',
        error: '编辑器尚未就绪，请稍后重试',
      };
    }

    const doc = editor.getJSON();
    const promptText = buildPromptText(doc, this.copyMode);
    if (!promptText.trim()) {
      logger.log('prepareCopy 失败：empty-content', { docSize: editor.state?.doc?.content?.size ?? null });
      return {
        ok: false,
        errorCode: 'empty-content',
        error: '当前无可复制内容',
      };
    }

    // 默认把当前页面路径放在最前面，方便 AI 定位元素所在页面；
    // 若输入框内已手动插入页面路径标签，则不再重复自动附带开头路径行。
    const copyText = buildCopyText(promptText, this.getPagePath(), this.copyMode, {
      includePagePath: !hasPagePathTag(doc),
    });
    logger.log('prepareCopy 成功', {
      copyMode: this.copyMode,
      promptLength: promptText.length,
      copyTextLength: copyText.length,
      charCount: promptText.length,
    });
    return {
      ok: true,
      promptText,
      copyText,
      charCount: promptText.length,
    };
  }

  /** 复制成功后的收尾：清空输入框并展示页面内 Toast */
  completeCopy(promptLength?: number): boolean {
    const editor = this.editor;
    if (!editor || editor.isDestroyed) {
      logger.warn('completeCopy 跳过：编辑器未就绪');
      return false;
    }
    const charCount = promptLength ?? buildPromptText(editor.getJSON(), this.copyMode).length;
    logger.log('completeCopy', {
      charCount,
      passedPromptLength: promptLength ?? null,
      docSizeBefore: editor.state?.doc?.content?.size ?? null,
    });
    editor.commands.clearContent(true);
    this.selectedElements.clear();
    const screenshotTargetChanged = this.lastPickedElement !== null;
    this.lastPickedElement = null;
    this.refreshSelectedOverlay();
    if (screenshotTargetChanged) {
      this.emit();
    }
    this.emitToast(`复制成功，已复制 ${charCount} 个字符`, 'success');
    return true;
  }

  /** 在页面上下文内执行完整复制流程（悬浮编辑器复制按钮及回车提交使用） */
  async copyPrompt(options?: { closeOnSuccess?: boolean }): Promise<CopyPromptResult> {
    logger.log('copyPrompt 开始', {
      mode: this.modeValue,
      closeOnSuccess: Boolean(options?.closeOnSuccess),
    });
    const prepared = this.prepareCopy();
    if (!prepared.ok) {
      logger.log('copyPrompt 结束：准备失败', {
        errorCode: prepared.errorCode,
        error: prepared.error,
      });
      this.emitToast(prepared.error, prepared.errorCode === 'empty-content' ? 'info' : 'error');
      return prepared;
    }

    const succeeded = await this.copyText(prepared.copyText);
    logger.log('copyPrompt 写入剪贴板结果', {
      succeeded,
      copyTextLength: prepared.copyText.length,
    });
    if (succeeded) {
      this.completeCopy(prepared.charCount);
      if (options?.closeOnSuccess) {
        this.close();
      }
      return { ok: true, charCount: prepared.charCount };
    }

    const error = '复制失败：请确认页面已获得焦点或剪贴板权限';
    this.emitToast(error, 'error');
    return { ok: false, errorCode: 'clipboard-failed', error };
  }

  /** 执行来自 popup / background 的扩展指令 */
  handleCommand(command: ExtensionCommand): CommandResponse {
    logger.log('handleCommand', { command, mode: this.modeValue });
    switch (command) {
      case 'get-state':
        return { ok: true, mode: this.modeValue };
      case 'open':
        this.open();
        return { ok: true, mode: this.modeValue };
      case 'close':
        this.close();
        return { ok: true, mode: this.modeValue };
      case 'toggle':
        this.toggle();
        return { ok: true, mode: this.modeValue };
      case 'toggle-picking':
        this.togglePicking();
        return { ok: true, mode: this.modeValue };
      case 'start-picking':
        this.startPicking();
        return { ok: true, mode: this.modeValue };
      case 'stop-picking':
        this.stopPicking();
        return { ok: true, mode: this.modeValue };
      case 'clear':
        this.clear();
        return { ok: true, mode: this.modeValue };
      case 'prepare-copy': {
        const prepared = this.prepareCopy();
        if (!prepared.ok) {
          return {
            ok: false,
            mode: this.modeValue,
            errorCode: prepared.errorCode,
            error: prepared.error,
          };
        }
        return {
          ok: true,
          mode: this.modeValue,
          copyText: prepared.copyText,
          charCount: prepared.charCount,
        };
      }
      case 'complete-copy': {
        const completed = this.completeCopy();
        if (!completed) {
          return {
            ok: false,
            mode: this.modeValue,
            errorCode: 'editor-not-ready',
            error: '编辑器尚未就绪，请稍后重试',
          };
        }
        return { ok: true, mode: this.modeValue };
      }
      default:
        logger.warn('handleCommand 未知指令', { command });
        return { ok: true, mode: this.modeValue };
    }
  }

  insertSnapshot(snapshot: ElementSnapshot): boolean {
    logger.log('insertSnapshot', {
      blockId: snapshot.id,
      tagName: snapshot.tagName,
      textLength: snapshot.text?.length ?? 0,
      htmlLength: snapshot.html?.length ?? 0,
      compactHtmlLength: snapshot.compactHtml?.length ?? 0,
      mode: this.modeValue,
    });
    return this.appendInlineTagAtEnd({
      type: 'elementBlock',
      attrs: { blockId: snapshot.id, snapshot },
    });
  }

  /** 把元素截图作为可删除的缩略图标签追加到文档末尾 */
  insertScreenshot(screenshot: ScreenshotSnapshot): boolean {
    logger.log('insertScreenshot', {
      blockId: screenshot.id,
      tagName: screenshot.tagName,
      width: screenshot.width,
      height: screenshot.height,
      dataUrlLength: screenshot.dataUrl?.length ?? 0,
      mode: this.modeValue,
    });
    const inserted = this.appendInlineTagAtEnd({
      type: 'screenshotBlock',
      attrs: { blockId: screenshot.id, screenshot },
    });
    if (inserted) {
      this.focusEditorSoon();
    }
    logger.log('insertScreenshot 结果', { inserted });
    return inserted;
  }

  /** 对最近一次选中的元素截图并以缩略图加入输入框（按钮与快捷键共用） */
  async captureScreenshotForLastSelected(): Promise<boolean> {
    const element = this.lastPickedElement;
    logger.log('captureScreenshotForLastSelected', {
      hasElement: Boolean(element),
      connected: Boolean(element?.isConnected),
      target: describeElement(element),
      mode: this.modeValue,
    });
    if (!element || !element.isConnected) {
      if (element) {
        this.lastPickedElement = null;
        this.emit();
      }
      this.emitToast(
        element ? '上一个选中的元素已从页面中移除，无法截图' : '请先选择一个页面元素再截图',
        'info',
      );
      return false;
    }
    return this.captureElementToEditor(element);
  }

  private async captureElementToEditor(element: Element): Promise<boolean> {
    const editor = this.editor;
    if (!editor || editor.isDestroyed) {
      logger.warn('captureElementToEditor 跳过：编辑器未就绪');
      this.emitToast('编辑器尚未就绪，请稍后重试', 'error');
      return false;
    }
    if (this.capturingScreenshot) {
      logger.log('captureElementToEditor 跳过：正在截图');
      return false;
    }
    logger.log('captureElementToEditor 开始', {
      target: describeElement(element),
      mode: this.modeValue,
    });
    this.capturingScreenshot = true;
    try {
      if (!element.isConnected) {
        throw new Error('目标元素已从页面中移除');
      }
      const result = await this.captureScreenshot(element, { pluginRoot: this.pluginHost });
      const tagName = element.tagName ? element.tagName.toLowerCase() : 'element';
      const snapshot: ScreenshotSnapshot = {
        id: createId(),
        dataUrl: result.dataUrl,
        width: result.width,
        height: result.height,
        tagName,
        pageUrl: location.href,
        pageTitle: document.title,
        timestamp: Date.now(),
      };
      if (!this.insertScreenshot(snapshot)) {
        logger.warn('captureElementToEditor 插入截图失败');
        return false;
      }
      if (this.modeValue === 'hidden') {
        this.setMode('editing');
      } else if (!this.editorVisibleValue) {
        this.editorVisibleValue = true;
        this.emit();
      }
      this.focusEditorSoon();
      const copied = await this.copyImage({
        blob: result.clipboardBlob,
        dataUrl: result.dataUrl,
      });
      if (copied) {
        this.emitToast(`已保存 <${tagName}> 元素截图并复制到剪贴板`, 'success');
      } else {
        this.emitToast(`已保存 <${tagName}> 元素截图，但复制图片到剪贴板失败`, 'info');
      }
      logger.log('captureElementToEditor 成功', {
        tagName,
        width: result.width,
        height: result.height,
        copied,
      });
      return true;
    } catch (error) {
      logger.error('captureElementToEditor 失败', {
        target: describeElement(element),
        error: describeError(error),
      });
      this.emitToast(error instanceof Error ? error.message : '元素截图失败', 'error');
      return false;
    } finally {
      this.capturingScreenshot = false;
    }
  }

  /**
   * 点击输入框下方的页面路径标签条时调用：
   * 把当前页面路径作为行内 tag 追加到文档末尾，并保持输入框聚焦。
   */
  insertPagePath(path?: string): boolean {
    const targetPath = (path ?? this.getPagePath()).trim();
    logger.log('insertPagePath', {
      mode: this.modeValue,
      pathLength: targetPath.length,
      pathPreview: targetPath.slice(0, 120),
    });
    if (!targetPath) {
      this.emitToast('当前页面路径为空', 'error');
      return false;
    }
    const inserted = this.appendInlineTagAtEnd({
      type: 'pagePathTag',
      attrs: { path: targetPath },
    });
    if (inserted) {
      this.focusEditorSoon();
    }
    logger.log('insertPagePath 结果', { inserted });
    return inserted;
  }

  /** 始终把行内标签追加到文档末尾，并补上输入法锚点与光标守护 */
  private appendInlineTagAtEnd(node: JSONContent): boolean {
    const editor = this.editor;
    if (!editor || editor.isDestroyed) {
      logger.warn('appendInlineTagAtEnd 跳过：编辑器未就绪', { nodeType: node.type });
      this.emitToast('编辑器尚未就绪，请稍后重试', 'error');
      return false;
    }

    // 始终追加到文档末尾：选择元素时编辑器通常处于失焦状态，
    // 旧光标位置可能停留在任意位置，追加末尾符合"选完继续描述"的使用方式。
    const appendAt = TextSelection.atEnd(editor.state.doc).from;
    logger.log('appendInlineTagAtEnd 开始', {
      nodeType: node.type,
      appendAt,
      docSizeBefore: editor.state.doc.content.size,
      selectionBefore: {
        from: editor.state.selection.from,
        to: editor.state.selection.to,
        empty: editor.state.selection.empty,
        type: editor.state.selection.constructor.name,
      },
      composing: editor.view.composing,
      hasFocus: editor.view.hasFocus(),
      mode: this.modeValue,
      editorVisible: this.editorVisibleValue,
    });
    // 标签后紧跟一个文本节点：
    // - 零宽空格是输入法组合锚点，缺失会导致组合范围被折叠、上屏文本追加在拼音后；
    // - 元素标签额外追加一个普通 ASCII 空格，避免光标紧贴标签边界触发选区/输入法异常；
    // - 页面路径标签与截图标签保持仅零宽空格。
    const trailingText =
      node.type === 'elementBlock' ? `${ZERO_WIDTH_SPACE} ` : ZERO_WIDTH_SPACE;
    // 行内原子标签占 1 个位置，文本节点占 trailingText.length 个位置；
    // 把光标放到文本节点右侧（元素标签即空格之后），选完可直接继续输入。
    const selectionPosition = appendAt + 1 + trailingText.length;
    editor
      .chain()
      .insertContentAt(
        appendAt,
        [node, { type: 'text', text: trailingText }],
        { updateSelection: false },
      )
      .setTextSelection(selectionPosition)
      .run();
    logger.log('appendInlineTagAtEnd 插入完成', {
      nodeType: node.type,
      expectedSelectionFrom: selectionPosition,
      docSizeAfter: editor.state.doc.content.size,
      selectionAfter: {
        from: editor.state.selection.from,
        to: editor.state.selection.to,
        empty: editor.state.selection.empty,
        type: editor.state.selection.constructor.name,
      },
      composing: editor.view.composing,
      hasFocus: editor.view.hasFocus(),
    });
    // 状态选区已经在末尾，但 DOM 光标只在编辑器已聚焦时才会被 ProseMirror 同步；
    // 这里立即同步一次，并开启一小段时间的光标守护，防止随后的聚焦/布局把原生
    // 光标重置到段落开头（第一个标签之前），导致用户直接键盘输入时文字跑到最前面。
    this.syncDomCaret(editor);
    this.startCaretGuard(editor);
    return true;
  }

  emitToast(message: string, tone: ToastTone): void {
    logger.log('toast', { tone, message, listeners: this.toastListeners.size });
    for (const listener of this.toastListeners) {
      listener({ message, tone });
    }
  }

  destroy(): void {
    logger.log('destroy', {
      mode: this.modeValue,
      selectedElements: this.selectedElements.size,
      knownElements: this.knownElements.size,
    });
    document.removeEventListener('keydown', this.keydownHandler, true);
    document.removeEventListener('selectionchange', this.handleSelectionChange, true);
    document.removeEventListener('pointerdown', this.handlePointerDown, true);
    this.stopCaretGuard();
    this.picker.destroy();
    this.areaPicker.destroy();
    this.selectedOverlay.destroy();
    this.selectedElements.clear();
    this.knownElements.clear();
    this.lastPickedElement = null;
    this.capturingScreenshot = false;
    this.editor = null;
    this.pluginHost = null;
    this.listeners.clear();
    this.toastListeners.clear();
    this.anchorListeners.clear();
  }

  private refreshSelectedOverlay(): void {
    const shouldShow = this.modeValue !== 'hidden';
    logger.log('refreshSelectedOverlay', {
      mode: this.modeValue,
      shouldShow,
      selectedCount: this.selectedElements.size,
    });
    this.selectedOverlay.update(this.selectedElements.values(), shouldShow);
  }

  /**
   * 页面 DOM 变化导致已选元素断开时，仅清理选中映射，保留编辑器里的标签与文本内容。
   * 由 SelectedOverlayLayer 同步回调，不反向触发蒙版刷新避免递归。
   */
  private handleElementsDisconnected(elements: Element[]): void {
    if (elements.length === 0) return;
    const disconnected = new Set(elements.filter((element) => !element.isConnected));
    if (disconnected.size === 0) return;

    const removedSelectedIds: string[] = [];
    for (const [blockId, element] of Array.from(this.selectedElements.entries())) {
      if (!element.isConnected || disconnected.has(element)) {
        this.selectedElements.delete(blockId);
        removedSelectedIds.push(blockId);
      }
    }

    const removedKnownIds: string[] = [];
    for (const [blockId, element] of Array.from(this.knownElements.entries())) {
      if (!element.isConnected || disconnected.has(element)) {
        this.knownElements.delete(blockId);
        removedKnownIds.push(blockId);
      }
    }

    let screenshotTargetCleared = false;
    if (
      this.lastPickedElement &&
      (!this.lastPickedElement.isConnected || disconnected.has(this.lastPickedElement))
    ) {
      this.lastPickedElement = null;
      screenshotTargetCleared = true;
    }

    if (removedSelectedIds.length > 0 || removedKnownIds.length > 0) {
      logger.log('handleElementsDisconnected 清理已断开元素映射（保留编辑器内容）', {
        removedSelectedIds,
        removedKnownIds,
        remainingSelected: this.selectedElements.size,
      });
    }
    if (screenshotTargetCleared) {
      this.emit();
    }
  }

  private handleElementPicked(element: Element, _options: ElementPickOptions): void {
    logger.log('handleElementPicked', {
      target: describeElement(element),
      connected: element.isConnected,
      alreadySelected: this.isElementSelected(element),
      mode: this.modeValue,
      editorVisible: this.editorVisibleValue,
    });
    if (this.isElementSelected(element)) {
      this.emitToast('该元素已选择，无法重复选择', 'info');
      return;
    }

    try {
      if (!element.isConnected) {
        throw new Error('目标元素已从页面中移除');
      }
      const rect = element.getBoundingClientRect();
      const snapshot = extractElementSnapshot(element);
      logger.log('handleElementPicked 提取快照', {
        target: describeElement(element),
        rect: {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        snapshotId: snapshot.id,
        textLength: snapshot.text.length,
        htmlLength: snapshot.html.length,
      });
      // 先预注册到 knownElements，确保 insertSnapshot 同步触发 onUpdate 时能立即命中
      this.knownElements.set(snapshot.id, element);
      const inserted = this.insertSnapshot(snapshot);
      if (!inserted) {
        this.knownElements.delete(snapshot.id);
      } else {
        this.selectedElements.set(snapshot.id, element);
        const targetChanged = this.lastPickedElement !== element;
        this.lastPickedElement = element;
        this.refreshSelectedOverlay();

        const revealed = !this.editorVisibleValue;
        this.editorVisibleValue = true;
        logger.log('handleElementPicked 插入成功', {
          blockId: snapshot.id,
          selectedElements: this.selectedElements.size,
          revealed,
          targetChanged,
          editorVisible: this.editorVisibleValue,
        });
        // 先通知锚点位置，再触发显示渲染，避免输入框首次出现在屏幕底部闪跳
        this.emitAnchor({
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        });
        if (revealed || targetChanged) {
          this.emit();
        }
        this.emitToast(`已插入 <${snapshot.tagName}> 元素`, 'success');
      }
    } catch (error) {
      logger.error('handleElementPicked 失败', {
        target: describeElement(element),
        error: describeError(error),
      });
      this.emitToast(error instanceof Error ? error.message : '元素信息提取失败', 'error');
    } finally {
      // 选中元素后保持选择模式不主动退出，同时保持编辑器焦点方便随时输入文字
      if (this.editorVisibleValue) {
        this.focusEditorSoon();
      }
    }
  }

  /**
   * 范围选择（拖拽框选）松手后的批量插入：
   * 按传入顺序逐个提取快照并追加到文档末尾，统一刷新蒙版、定位锚点并给出一次汇总提示。
   */
  private handleAreaSelected(elements: Element[], selectionRect: SelectionRect): void {
    const inserted: Element[] = [];
    const seen = new Set<Element>();
    let failed = 0;
    logger.log('handleAreaSelected 开始', {
      inputCount: elements.length,
      selectionRect,
      mode: this.modeValue,
      editorVisible: this.editorVisibleValue,
    });

    for (const element of elements) {
      if (seen.has(element)) continue;
      seen.add(element);
      if (this.isElementSelected(element) || !element.isConnected) continue;
      try {
        const snapshot = extractElementSnapshot(element);
        // 先预注册到 knownElements，确保 insertSnapshot 同步触发 onUpdate 时能立即命中
        this.knownElements.set(snapshot.id, element);
        if (this.insertSnapshot(snapshot)) {
          this.selectedElements.set(snapshot.id, element);
          inserted.push(element);
        } else {
          this.knownElements.delete(snapshot.id);
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }

    logger.log('handleAreaSelected 插入循环结束', {
      inputCount: elements.length,
      insertedCount: inserted.length,
      failed,
      selectedElements: this.selectedElements.size,
    });
    if (inserted.length === 0) {
      if (failed > 0) {
        this.emitToast('选中的元素信息提取失败', 'error');
      } else {
        this.emitToast('未选中任何元素', 'info');
      }
      return;
    }

    this.refreshSelectedOverlay();

    // 最近一次选中的元素供「保存元素截图」按钮与快捷键使用
    const lastInserted = inserted[inserted.length - 1] ?? null;
    const targetChanged = lastInserted !== null && this.lastPickedElement !== lastInserted;
    this.lastPickedElement = lastInserted;

    const revealed = !this.editorVisibleValue;
    this.editorVisibleValue = true;
    const areaAnchor = computeAreaAnchor(inserted, selectionRect);
    logger.log('handleAreaSelected 锚点与显示', {
      anchor: areaAnchor,
      revealed,
      targetChanged,
      lastTarget: describeElement(lastInserted),
    });
    // 先通知锚点位置，再触发显示渲染，避免输入框首次出现在屏幕底部闪跳
    this.emitAnchor(areaAnchor);
    if (revealed || targetChanged) {
      this.emit();
    }
    this.emitToast(
      failed > 0
        ? `已插入 ${inserted.length} 个元素，${failed} 个元素提取失败`
        : `已插入 ${inserted.length} 个元素`,
      failed > 0 ? 'info' : 'success',
    );
    if (this.editorVisibleValue) {
      this.focusEditorSoon();
    }
  }

  private emitAnchor(anchor: PickAnchor): void {
    logger.log('emitAnchor', { anchor, listeners: this.anchorListeners.size });
    for (const listener of this.anchorListeners) {
      listener(anchor);
    }
  }

  /** 让输入框获得焦点（延后到当前点击事件与显示渲染完成） */
  private focusEditorSoon(): void {
    const focusNow = () => {
      if (this.modeValue === 'hidden' || !this.editorVisibleValue) {
        logger.log('focusEditorSoon.focusNow 跳过：输入框不可见', {
          mode: this.modeValue,
          editorVisible: this.editorVisibleValue,
        });
        return;
      }
      const editor = this.editor;
      if (!editor || editor.isDestroyed) {
        logger.log('focusEditorSoon.focusNow 跳过：编辑器未就绪');
        return;
      }
      if (editor.view.composing) {
        logger.log('focusEditorSoon.focusNow 跳过：正在输入法组合');
        return;
      }
      const hadFocus = editor.view.hasFocus();
      const selection = editor.state.selection;
      // 已经聚焦时不要重复触发 Tiptap 的 focus 命令，避免打断用户已开始的键盘或输入法组合
      if (!hadFocus) {
        // 不滚动页面：输入框是 fixed 定位，滚动会让页面跳动并脱离所选元素
        editor.commands.focus(null, { scrollIntoView: false });
        // Tiptap 的 focus 命令把真正的 view.focus() 推到 requestAnimationFrame；
        // 而 view.focus() 是唯一会把状态选区写回原生光标的地方。这里同步执行一次，
        // 不依赖 rAF 的执行时机（后台页面/重负载页面上 rAF 可能被节流）。
        editor.view.focus();
      }
      logger.log('focusEditorSoon.focusNow', {
        hadFocus,
        mode: this.modeValue,
        editorVisible: this.editorVisibleValue,
        selection: { from: selection.from, to: selection.to, empty: selection.empty },
        composing: editor.view.composing,
        docSize: editor.state.doc.content.size,
      });
      this.syncDomCaret(editor);
      this.startCaretGuard(editor);
      this.ensureEditorFocus(editor);
    };

    logger.log('focusEditorSoon 安排', {
      mode: this.modeValue,
      editorVisible: this.editorVisibleValue,
      composing: this.editor?.view.composing ?? null,
    });
    setTimeout(() => {
      const editor = this.editor;
      if (!editor || editor.isDestroyed) {
        logger.log('focusEditorSoon 定时器跳过：编辑器未就绪');
        return;
      }
      // 输入法正在上屏时不抢焦点，等 composition 结束后再聚焦，避免打断组合输入
      if (editor.view.composing) {
        logger.log('focusEditorSoon 等待 compositionend 再聚焦', {
          selection: {
            from: editor.state.selection.from,
            to: editor.state.selection.to,
            empty: editor.state.selection.empty,
          },
        });
        editor.view.dom.addEventListener('compositionend', focusNow, { once: true });
        return;
      }
      focusNow();
    }, 0);
  }

  /**
   * Tiptap 的 focus 命令依赖 requestAnimationFrame，页面被遮挡或切到后台时
   * rAF 可能被节流而不执行，导致点选元素后输入框丢失焦点。
   * 这里延迟一小段时间检查一次，仍未聚焦时直接调用 view.focus() 兜底。
   */
  private ensureEditorFocus(editor: Editor): void {
    setTimeout(() => {
      if (this.modeValue === 'hidden' || !this.editorVisibleValue) {
        logger.log('ensureEditorFocus 跳过：输入框不可见');
        return;
      }
      const current = this.editor;
      if (!current || current.isDestroyed || current !== editor) {
        logger.log('ensureEditorFocus 跳过：编辑器实例变化或已销毁');
        return;
      }
      // 输入法组合期间绝不调用 view.focus()，防止重置 DOM 选区导致上屏文本覆盖元素标签
      if (current.view.composing) {
        logger.log('ensureEditorFocus 跳过：正在输入法组合');
        return;
      }
      const hadFocus = current.view.hasFocus();
      if (!hadFocus) {
        current.view.focus();
      }
      logger.log('ensureEditorFocus 检查完成', {
        hadFocus,
        didFocus: !hadFocus,
        selection: {
          from: current.state.selection.from,
          to: current.state.selection.to,
          empty: current.state.selection.empty,
        },
        composing: current.view.composing,
      });
      // 兜底再同步一次原生光标（已被聚焦时是幂等操作）
      this.syncDomCaret(current);
    }, 60);
  }

  /** 把状态选区同步到原生 DOM 光标（只在编辑器已聚焦、未在输入法组合时执行） */
  private syncDomCaret(editor: Editor): void {
    if (editor.isDestroyed) {
      logger.log('syncDomCaret 跳过：编辑器已销毁');
      return;
    }
    const view = editor.view;
    // 输入法组合期间绝不改动选区，否则上屏文本会被拆到别的位置
    if (view.composing) {
      logger.log('syncDomCaret 跳过：正在输入法组合', {
        selection: {
          from: editor.state.selection.from,
          to: editor.state.selection.to,
          empty: editor.state.selection.empty,
        },
      });
      return;
    }
    // 未聚焦时 ProseMirror 不会写原生选区，交给 focusEditorSoon / ensureEditorFocus 处理
    if (!view.hasFocus()) {
      logger.log('syncDomCaret 跳过：编辑器未聚焦', {
        selection: {
          from: editor.state.selection.from,
          to: editor.state.selection.to,
          empty: editor.state.selection.empty,
        },
      });
      return;
    }
    logger.log('syncDomCaret 调用 view.focus 写回原生光标', {
      selection: {
        from: editor.state.selection.from,
        to: editor.state.selection.to,
        empty: editor.state.selection.empty,
        type: editor.state.selection.constructor.name,
      },
    });
    // view.focus() 已聚焦时是幂等操作（preventScroll 聚焦 + domSel.sync()），
    // 不抢页面焦点、不触发滚动，只把状态选区写回原生光标
    view.focus();
  }

  /**
   * 开启「原生光标守护」。
   *
   * 背景：选元素后输入框可能刚从隐藏变为可见，Chrome 在程序化聚焦瞬间（或随后的
   * 布局/高度过渡中）会把 contenteditable 的原生光标重置到段落开头，也就是第一个
   * 标签之前。ProseMirror 只在「编辑器拥有选区」时才会把状态选区写回 DOM，而且同步
   * 过一次（domSel.synced）后就不再复核原生光标，于是一次重置就可能一直残留：用户
   * 紧接着直接敲键盘时，输入位置变成段落开头，文字就跑到输入框最前面。
   *
   * 这里在选完元素后的一小段时间窗口内监听原生选区，发现光标被折叠到文档开头就立即
   * 恢复到最后一个标签之后；用户自己点击输入框（说明是他主动定位光标）时停止守护。
   */
  private startCaretGuard(editor: Editor): void {
    this.caretGuardEditor = editor;
    this.caretGuardUntil = Date.now() + CARET_GUARD_WINDOW_MS;
    logger.log('startCaretGuard 开启光标守护', {
      until: this.caretGuardUntil,
      windowMs: CARET_GUARD_WINDOW_MS,
      mode: this.modeValue,
      editorVisible: this.editorVisibleValue,
      startsWithTag: startsWithTagNode(editor),
      composing: editor.view.composing,
      hasFocus: editor.view.hasFocus(),
      selection: {
        from: editor.state.selection.from,
        to: editor.state.selection.to,
        empty: editor.state.selection.empty,
      },
    });
  }

  private stopCaretGuard(): void {
    if (this.caretGuardEditor || this.caretGuardUntil !== 0) {
      logger.log('stopCaretGuard 关闭光标守护', {
        hadEditor: Boolean(this.caretGuardEditor),
        until: this.caretGuardUntil,
      });
    }
    this.caretGuardEditor = null;
    this.caretGuardUntil = 0;
  }

  /** 原生选区变化时，把被浏览器重置到文档开头的光标恢复到最后一个标签之后 */
  private handleSelectionChange = (): void => {
    if (!this.isCaretGuardActive()) return;
    const editor = this.caretGuardEditor;
    if (!editor || editor.isDestroyed) return;
    const resetToStart = this.isCaretResetToDocStart(editor);
    logger.log('selectionchange 守护检查', {
      resetToStart,
      composing: editor.view.composing,
      hasFocus: editor.view.hasFocus(),
      startsWithTag: startsWithTagNode(editor),
      selection: {
        from: editor.state.selection.from,
        to: editor.state.selection.to,
        empty: editor.state.selection.empty,
        type: editor.state.selection.constructor.name,
      },
    });
    if (!resetToStart) return;

    // 状态选区可能已经被 ProseMirror 反向同步到段落开头，这里统一恢复到文档末尾
    const endPosition = TextSelection.atEnd(editor.state.doc).from;
    const selection = editor.state.selection;
    logger.log('selectionchange 检测到光标被重置到文档开头，恢复末尾', {
      currentFrom: selection.from,
      currentTo: selection.to,
      endPosition,
    });
    if (!selection.empty || selection.from !== endPosition) {
      editor.commands.setTextSelection(endPosition);
    }
    editor.view.focus();
  };

  /** 用户主动点击输入框时，说明是他自己在定位光标，立即停止守护 */
  private handlePointerDown = (event: Event): void => {
    if (!this.isCaretGuardActive()) return;
    const pluginHost = this.pluginHost;
    if (!pluginHost) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (path.includes(pluginHost)) {
      logger.log('pointerdown 命中插件宿主，停止光标守护', {
        target: describeElement(event.target as Element | null),
      });
      this.stopCaretGuard();
    }
  };

  private isCaretGuardActive(): boolean {
    if (this.caretGuardUntil === 0) return false;
    if (Date.now() > this.caretGuardUntil) {
      logger.log('isCaretGuardActive 超时，自动停止守护', {
        caretGuardUntil: this.caretGuardUntil,
      });
      this.stopCaretGuard();
      return false;
    }
    if (this.modeValue === 'hidden' || !this.editorVisibleValue) return false;
    return true;
  }

  /**
   * 判断原生光标是否被浏览器重置到了文档开头（段落起始、第一个标签之前）。
   * 只认「折叠选区 + 映射回文档位置 ≤ 1」这种浏览器重置的典型形态。
   */
  private isCaretResetToDocStart(editor: Editor): boolean {
    const view = editor.view;
    if (view.composing || !view.hasFocus()) {
      logger.log('isCaretResetToDocStart=false：正在输入法组合或未聚焦', {
        composing: view.composing,
        hasFocus: view.hasFocus(),
      });
      return false;
    }
    // 只有「段落开头就是第一个行内标签」时，光标落到文档开头才算异常；
    // 文档开头是普通文字时，位置 1 是正常的光标位置，不能干预用户操作
    if (!startsWithTagNode(editor)) {
      logger.log('isCaretResetToDocStart=false：文档开头不是行内标签');
      return false;
    }

    let selection: Selection | null = null;
    try {
      // view.root 就是编辑器所在的 Document / ShadowRoot，Shadow DOM 下必须用后者
      const root = view.root as Document & { getSelection?: () => Selection | null };
      selection = root.getSelection ? root.getSelection() : null;
    } catch (error) {
      logger.warn('isCaretResetToDocStart=false：读取原生选区失败', {
        error: describeError(error),
      });
      return false;
    }
    if (!selection || !selection.anchorNode || !selection.focusNode) {
      logger.log('isCaretResetToDocStart=false：原生选区缺失', {
        hasSelection: Boolean(selection),
        anchorNode: selection?.anchorNode?.nodeName ?? null,
        focusNode: selection?.focusNode?.nodeName ?? null,
      });
      return false;
    }
    // 只认折叠选区
    const sameNode = selection.anchorNode === selection.focusNode;
    const sameOffset = selection.anchorOffset === selection.focusOffset;
    if (!sameNode || !sameOffset) {
      logger.log('isCaretResetToDocStart=false：原生选区非折叠', {
        sameNode,
        sameOffset,
        anchorNode: selection.anchorNode.nodeName,
        anchorOffset: selection.anchorOffset,
        focusNode: selection.focusNode.nodeName,
        focusOffset: selection.focusOffset,
      });
      return false;
    }

    try {
      const pos = view.posAtDOM(selection.anchorNode, selection.anchorOffset);
      const reset = pos <= 1;
      logger.log('isCaretResetToDocStart 结果', {
        anchorNode: selection.anchorNode.nodeName,
        anchorOffset: selection.anchorOffset,
        focusNode: selection.focusNode.nodeName,
        focusOffset: selection.focusOffset,
        collapsed: true,
        pos,
        reset,
      });
      return reset;
    } catch (error) {
      logger.warn('isCaretResetToDocStart=false：posAtDOM 抛错', {
        error: describeError(error),
      });
      return false;
    }
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    // Esc：选择态退出选择模式，普通编辑态直接关闭输入框；隐藏态不拦截原网页
    if (event.key === 'Escape' && !event.repeat && !event.isComposing) {
      if (this.modeValue === 'selecting') {
        logger.log('Esc 退出元素选择模式', { mode: this.modeValue });
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        this.stopPicking();
        return;
      }
      if (this.modeValue === 'area-selecting') {
        logger.log('Esc 退出范围选择模式', { mode: this.modeValue });
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        this.stopAreaSelecting();
        return;
      }
      if (this.modeValue === 'editing') {
        logger.log('Esc 关闭输入框', { mode: this.modeValue });
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        this.close();
        return;
      }
    }

    // 精确匹配修饰键；matchesShortcut 内部已忽略长按重复与输入法组合
    if (matchesShortcut(event, this.shortcut)) {
      logger.log('快捷键命中：元素选择', {
        code: event.code,
        mode: this.modeValue,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        meta: event.metaKey,
        composing: event.isComposing,
      });
      // 快捷键允许在编辑器聚焦时触发：进入选择模式后编辑器会自动获得焦点，
      // 若继续过滤插件宿主，用户再按一次就无法切回编辑模式。
      // 输入法组合期已由 matchesShortcut 忽略，录制页也会拒绝常用编辑组合。
      this.consumeShortcutEvent(event);
      if (this.modeValue === 'hidden') {
        // 编辑器关闭时直接打开并进入选择模式
        this.startPicking();
      } else {
        // editing <-> selecting；在范围选择模式时切换到单选模式
        this.togglePicking();
      }
      return;
    }

    if (matchesShortcut(event, this.areaShortcut)) {
      logger.log('快捷键命中：范围选择', {
        code: event.code,
        mode: this.modeValue,
      });
      this.consumeShortcutEvent(event);
      // hidden -> 直接进入范围选择模式；再次按下退出（回到 editing 或 hidden），
      // 在 editing / selecting 下切换到范围选择模式，与点击范围选择按钮行为一致。
      this.toggleAreaSelecting();
      return;
    }

    if (matchesShortcut(event, this.screenshotShortcut)) {
      logger.log('快捷键命中：保存截图', {
        code: event.code,
        mode: this.modeValue,
      });
      this.consumeShortcutEvent(event);
      void this.captureScreenshotForLastSelected();
      return;
    }

    if (matchesShortcut(event, this.clearShortcut)) {
      // 输入框隐藏（hidden 或选择模式尚未展开输入框）时同样拦截并清空，
      // 避免按键落到页面自身操作
      logger.log('快捷键命中：清空编辑器', {
        code: event.code,
        mode: this.modeValue,
      });
      this.consumeShortcutEvent(event);
      this.clear();
      return;
    }

    if (matchesShortcut(event, this.panelShortcut)) {
      logger.log('快捷键命中：呼出/收起输入框面板', {
        code: event.code,
        mode: this.modeValue,
        editorVisible: this.editorVisibleValue,
      });
      this.consumeShortcutEvent(event);
      this.togglePanel();
    }
  };

  private consumeShortcutEvent(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
