import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { copyTextToClipboard } from '../../core/clipboard';
import { ZERO_WIDTH_SPACE } from '../../core/constants';
import { buildCopyText, buildPromptText } from '../../core/prompt-builder';
import { DEFAULT_SHORTCUT, matchesShortcut, normalizeShortcut } from '../../core/shortcut';
import type {
  AppMode,
  CommandResponse,
  ElementSnapshot,
  ExtensionCommand,
  ShortcutConfig,
  ToastMessage,
  ToastTone,
} from '../../core/types';
import { extractElementSnapshot } from './extractor/dom-extractor';
import { ElementPicker, type ElementPickOptions } from './picker/element-picker';

/** 可替换的选择器接口，便于单元测试注入 stub */
export interface PickerLike {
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
  /** 进入元素选择模式的快捷键，缺省使用 Alt + Shift + X */
  shortcut?: ShortcutConfig;
  /** 剪贴板写入实现，便于单元测试注入 */
  copyText?: (text: string) => Promise<boolean>;
  /** 获取当前页面路径（含 query），便于单元测试注入 */
  getPagePath?: () => string;
}

/**
 * 插件在单个标签页中的状态控制器。
 * 负责 AppMode 状态机、元素选择器生命周期、快捷键以及编辑器实例的桥接。
 */
export class AppController {
  private modeValue: AppMode = 'hidden';
  private readonly listeners = new Set<() => void>();
  private readonly toastListeners = new Set<(toast: ToastMessage) => void>();
  private readonly anchorListeners = new Set<(anchor: PickAnchor) => void>();
  private editor: Editor | null = null;
  private pluginHost: Element | null = null;
  private shortcut: ShortcutConfig;
  private readonly picker: PickerLike;
  private readonly copyText: (text: string) => Promise<boolean>;
  private readonly getPagePath: () => string;
  private readonly keydownHandler: (event: KeyboardEvent) => void;

  constructor(options: AppControllerOptions = {}) {
    this.shortcut = normalizeShortcut(options.shortcut ?? DEFAULT_SHORTCUT);
    this.copyText = options.copyText ?? copyTextToClipboard;
    this.getPagePath = options.getPagePath ?? (() => `${location.pathname}${location.search}`);
    this.picker =
      options.picker ??
      new ElementPicker({
        getPluginRoot: () => this.pluginHost,
        onPick: (element, pickOptions) => this.handleElementPicked(element, pickOptions),
        onCancel: () => this.setMode('editing'),
      });
    this.keydownHandler = this.handleKeyDown;
    document.addEventListener('keydown', this.keydownHandler, true);
  }

  get mode(): AppMode {
    return this.modeValue;
  }

  /** 更新快捷键配置；设置页保存后由 content script 通过 storage 变化调用 */
  setShortcut(shortcut: ShortcutConfig): void {
    this.shortcut = normalizeShortcut(shortcut);
  }

  /** 供 useSyncExternalStore 使用，引用保持稳定 */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getModeSnapshot = (): AppMode => this.modeValue;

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
  }

  attachEditor(editor: Editor): void {
    this.editor = editor;
  }

  detachEditor(editor: Editor): void {
    if (this.editor === editor) this.editor = null;
  }

  setMode(mode: AppMode): void {
    if (mode === this.modeValue) return;
    this.modeValue = mode;

    if (mode === 'selecting') {
      this.picker.start();
      // 进入选择模式后保持编辑器焦点：点击页面元素会被 picker 阻止默认聚焦，
      // 因此不会打断多选，同时用户随时可以直接打字。
      this.focusEditorSoon();
    } else {
      this.picker.stop();
      if (mode === 'editing') {
        // 打开编辑器或退出选择模式后，输入框自动获取焦点
        this.focusEditorSoon();
      }
    }
    this.emit();
  }

  open(): void {
    if (this.modeValue === 'hidden') {
      this.setMode('editing');
    } else {
      this.focusEditorSoon();
    }
  }

  close(): void {
    this.setMode('hidden');
  }

  toggle(): void {
    this.setMode(this.modeValue === 'hidden' ? 'editing' : 'hidden');
  }

  togglePicking(): void {
    if (this.modeValue === 'editing') {
      this.setMode('selecting');
    } else if (this.modeValue === 'selecting') {
      this.setMode('editing');
    }
  }

  startPicking(): void {
    this.setMode('selecting');
  }

  stopPicking(): void {
    if (this.modeValue === 'selecting') this.setMode('editing');
  }

  clear(): void {
    if (!this.editor || this.editor.isDestroyed) return;
    this.editor.chain().focus().clearContent(true).run();
    this.emitToast('已清空编辑器，可使用 Ctrl+Z 撤销', 'success');
  }

  /**
   * 校验编辑器状态并构建带页面路径前缀的待复制提示词。
   * 供悬浮编辑器内复制与 popup 远程复制共同复用，保证规则完全一致。
   */
  prepareCopy(): PrepareCopyResult {
    if (this.modeValue === 'hidden') {
      return {
        ok: false,
        errorCode: 'editor-closed',
        error: '当前页面未打开编辑器',
      };
    }

    const editor = this.editor;
    if (!editor || editor.isDestroyed) {
      return {
        ok: false,
        errorCode: 'editor-not-ready',
        error: '编辑器尚未就绪，请稍后重试',
      };
    }

    const promptText = buildPromptText(editor.getJSON());
    if (!promptText.trim()) {
      return {
        ok: false,
        errorCode: 'empty-content',
        error: '当前无可复制内容',
      };
    }

    // 把当前页面路径放在最前面，方便 AI 定位元素所在页面
    const copyText = buildCopyText(promptText, this.getPagePath());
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
    if (!editor || editor.isDestroyed) return false;
    const charCount = promptLength ?? buildPromptText(editor.getJSON()).length;
    editor.commands.clearContent(true);
    this.emitToast(`已复制提示词（${charCount} 字），输入框已清空`, 'success');
    return true;
  }

  /** 在页面上下文内执行完整复制流程（悬浮编辑器复制按钮使用） */
  async copyPrompt(): Promise<CopyPromptResult> {
    const prepared = this.prepareCopy();
    if (!prepared.ok) {
      this.emitToast(prepared.error, prepared.errorCode === 'empty-content' ? 'info' : 'error');
      return prepared;
    }

    const succeeded = await this.copyText(prepared.copyText);
    if (succeeded) {
      this.completeCopy(prepared.charCount);
      return { ok: true, charCount: prepared.charCount };
    }

    const error = '复制失败：请确认页面已获得焦点或剪贴板权限';
    this.emitToast(error, 'error');
    return { ok: false, errorCode: 'clipboard-failed', error };
  }

  /** 执行来自 popup / background 的扩展指令 */
  handleCommand(command: ExtensionCommand): CommandResponse {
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
        return { ok: true, mode: this.modeValue };
    }
  }

  insertSnapshot(snapshot: ElementSnapshot): boolean {
    const editor = this.editor;
    if (!editor || editor.isDestroyed) {
      this.emitToast('编辑器尚未就绪，请稍后重试', 'error');
      return false;
    }

    // 始终追加到文档末尾：选择元素时编辑器通常处于失焦状态，
    // 旧光标位置可能停留在任意位置，追加末尾符合"选完继续描述"的使用方式。
    const appendAt = TextSelection.atEnd(editor.state.doc).from;
    const elementNode = {
      type: 'elementBlock',
      attrs: { blockId: snapshot.id, snapshot },
    };
    editor
      .chain()
      // 标签后紧跟一个零宽空格文本节点：输入法组合需要文本节点作为锚点，
      // 否则组合范围会被折叠，上屏文本追加在拼音后造成重复输入。
      .insertContentAt(
        appendAt,
        [elementNode, { type: 'text', text: ZERO_WIDTH_SPACE }],
        { updateSelection: false },
      )
      // 标签和零宽空格各占 1 个位置，把光标放到零宽空格右侧
      .setTextSelection(appendAt + 2)
      .run();
    return true;
  }

  emitToast(message: string, tone: ToastTone): void {
    for (const listener of this.toastListeners) {
      listener({ message, tone });
    }
  }

  destroy(): void {
    document.removeEventListener('keydown', this.keydownHandler, true);
    this.picker.destroy();
    this.editor = null;
    this.pluginHost = null;
    this.listeners.clear();
    this.toastListeners.clear();
    this.anchorListeners.clear();
  }

  private handleElementPicked(element: Element, options: ElementPickOptions): void {
    try {
      if (!element.isConnected) {
        throw new Error('目标元素已从页面中移除');
      }
      const rect = element.getBoundingClientRect();
      const snapshot = extractElementSnapshot(element);
      const inserted = this.insertSnapshot(snapshot);
      if (inserted) {
        this.emitAnchor({
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        });
        this.emitToast(
          options.keepActive
            ? `已插入 <${snapshot.tagName}>，按住 Ctrl 可继续多选`
            : `已插入 <${snapshot.tagName}> 元素`,
          'success',
        );
      }
    } catch (error) {
      this.emitToast(error instanceof Error ? error.message : '元素信息提取失败', 'error');
    } finally {
      if (!options.keepActive) {
        this.setMode('editing');
      } else {
        // Ctrl 多选期间也保持编辑器焦点：picker 会阻止页面元素的默认聚焦行为，
        // 继续点击不会打断输入。
        this.focusEditorSoon();
      }
    }
  }

  private emitAnchor(anchor: PickAnchor): void {
    for (const listener of this.anchorListeners) {
      listener(anchor);
    }
  }

  /** 让输入框获得焦点（延后到当前点击事件处理完成） */
  private focusEditorSoon(): void {
    const focusNow = () => {
      if (this.modeValue === 'hidden') return;
      const editor = this.editor;
      if (!editor || editor.isDestroyed) return;
      // 不滚动页面：输入框是 fixed 定位，滚动会让页面跳动并脱离所选元素
      editor.commands.focus(null, { scrollIntoView: false });
      this.ensureEditorFocus(editor);
    };

    setTimeout(() => {
      const editor = this.editor;
      if (!editor || editor.isDestroyed) return;
      // 输入法正在上屏时不抢焦点，等 composition 结束后再聚焦，避免打断组合输入
      if (editor.view.composing) {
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
      if (this.modeValue === 'hidden') return;
      const current = this.editor;
      if (!current || current.isDestroyed || current !== editor) return;
      if (!current.view.hasFocus()) {
        current.view.focus();
      }
    }, 60);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    // 精确匹配修饰键；matchesShortcut 内部已忽略长按重复与输入法组合
    if (!matchesShortcut(event, this.shortcut)) return;

    // 快捷键允许在编辑器聚焦时触发：进入选择模式后编辑器会自动获得焦点，
    // 若继续过滤插件宿主，用户再按一次就无法切回编辑模式。
    // 输入法组合期已由 matchesShortcut 忽略，录制页也会拒绝常用编辑组合。
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    if (this.modeValue === 'hidden') {
      // 编辑器关闭时直接打开并进入选择模式
      this.startPicking();
    } else {
      // editing <-> selecting
      this.togglePicking();
    }
  };

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
