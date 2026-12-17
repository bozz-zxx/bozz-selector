import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  DEFAULT_AREA_SELECT_SCOPE,
  normalizeAreaSelectScope,
} from '../../core/area-select-scope';
import { BrandLogoBadge } from '../../core/brand-logo';
import { PRODUCT_NAME } from '../../core/constants';
import { createLogger } from '../../core/logger';
import { DEFAULT_COPY_MODE } from '../../core/copy-mode';
import {
  DEFAULT_AREA_SHORTCUT,
  DEFAULT_CLEAR_SHORTCUT,
  DEFAULT_PANEL_SHORTCUT,
  DEFAULT_SCREENSHOT_SHORTCUT,
  DEFAULT_SHORTCUT,
  formatShortcut,
  formatShortcutCompact,
  getShortcutParts,
  isCommonEditingShortcut,
  isMacPlatform,
  isModifierCode,
  isReservedShortcut,
  isSupportedShortcutCode,
  shortcutEquals,
  shortcutFromKeyboardEvent,
} from '../../core/shortcut';
import {
  loadAreaSelectScope,
  loadAreaShortcutConfig,
  loadClearShortcutConfig,
  loadCopyMode,
  loadPanelShortcutConfig,
  loadScreenshotShortcutConfig,
  loadShortcutConfig,
  saveAreaSelectScope,
  saveAreaShortcutConfig,
  saveClearShortcutConfig,
  saveCopyMode,
  savePanelShortcutConfig,
  saveScreenshotShortcutConfig,
  saveShortcutConfig,
} from '../../core/storage';
import type { AreaSelectScope, CopyMode, ShortcutConfig } from '../../core/types';
import { buildCopyModeExamples } from './copy-mode-example';

const logger = createLogger('options');

type FeedbackTone = 'success' | 'error' | 'info';

const COPY_MODE_OPTIONS: Array<{
  value: CopyMode;
  title: string;
  hint?: string;
  description: string;
  features: string[];
}> = [
  {
    value: 'normal',
    title: '详细模式',
    description:
      '页面路径 + 完整多层 HTML（保持默认层级截断）+ 单行紧凑 CSS，适合精确排查和修改样式。',
    features: ['含路径', '默认 HTML', '紧凑 CSS'],
  },
  {
    value: 'compact',
    title: '简洁模式',
    hint: '默认',
    description:
      '页面路径 + 仅保留一层闭合 HTML（深层用 … 省略）+ 去除 CSS 与空行，更省 Token。',
    features: ['去除 CSS', '仅保留一层子元素', '省 Token'],
  },
];

const AREA_SCOPE_OPTIONS: Array<{
  value: AreaSelectScope;
  title: string;
  hint?: string;
  description: string;
  features: string[];
}> = [
  {
    value: 'top-level',
    title: '仅包含父元素',
    hint: '默认',
    description:
      '在父容器内框选子元素时不会误选未被完整包住的父容器；仅当选区完整包住某个父容器时，才只保留最外层父元素并去重其内部子元素。',
    features: ['精确命中子元素', '完整包住才保留父元素', '祖先去重'],
  },
  {
    value: 'all',
    title: '包含所有元素',
    description:
      '保留选区内命中的所有元素与子层级（不做祖先去重）；同样不会把未被选区完整包住的外层父容器一并选入。',
    features: ['保留父子层级', '不做祖先去重', '不误选外层父容器'],
  },
];

const CARD_SHADOW = 'shadow-[0_1px_4px_rgba(15,20,25,0.04)]';

type ShortcutAction = 'pick' | 'area' | 'clear' | 'screenshot' | 'panel';

type OptionsTabId = 'shortcuts' | 'modes';

const OPTIONS_TABS: Array<{ id: OptionsTabId; label: string; controls: string }> = [
  { id: 'shortcuts', label: '快捷键设置', controls: 'panel-shortcuts' },
  { id: 'modes', label: '提示词与选择模式', controls: 'panel-modes' },
];

interface ShortcutItem {
  id: ShortcutAction;
  title: string;
  description: string;
  defaultValue: ShortcutConfig;
}

const SHORTCUT_ITEMS: ShortcutItem[] = [
  {
    id: 'pick',
    title: '选择页面元素',
    description: '按下后直接进入元素选择模式；输入框已打开时在编辑与选择模式之间切换。',
    defaultValue: DEFAULT_SHORTCUT,
  },
  {
    id: 'area',
    title: '范围选择（拖拽框选）',
    description: '按下后进入范围选择模式，在页面上按住鼠标左键拖拽框选元素；再次按下或按 Esc 退出。',
    defaultValue: DEFAULT_AREA_SHORTCUT,
  },
  {
    id: 'clear',
    title: '清空输入框',
    description: '清空输入框中所有元素标签、截图、页面路径与文字，清空后可用 Ctrl + Z 撤销。',
    defaultValue: DEFAULT_CLEAR_SHORTCUT,
  },
  {
    id: 'screenshot',
    title: '保存上一个选中元素截图',
    description: '对最近一次选中的页面元素截图，并把缩略图添加到输入框。',
    defaultValue: DEFAULT_SCREENSHOT_SHORTCUT,
  },
  {
    id: 'panel',
    title: '呼出/收起输入框面板',
    description:
      '输入框隐藏时按下会显示并聚焦输入框（进入普通编辑态，不进入选择模式）；输入框已显示时按下则收起面板，处于选择或范围选择态时同时退出。',
    defaultValue: DEFAULT_PANEL_SHORTCUT,
  },
];

const DEFAULT_SHORTCUTS: Record<ShortcutAction, ShortcutConfig> = {
  pick: DEFAULT_SHORTCUT,
  area: DEFAULT_AREA_SHORTCUT,
  clear: DEFAULT_CLEAR_SHORTCUT,
  screenshot: DEFAULT_SCREENSHOT_SHORTCUT,
  panel: DEFAULT_PANEL_SHORTCUT,
};

const SHORTCUT_LOADERS: Record<ShortcutAction, () => Promise<ShortcutConfig | null>> = {
  pick: loadShortcutConfig,
  area: loadAreaShortcutConfig,
  clear: loadClearShortcutConfig,
  screenshot: loadScreenshotShortcutConfig,
  panel: loadPanelShortcutConfig,
};

const SHORTCUT_SAVERS: Record<ShortcutAction, (config: ShortcutConfig) => Promise<boolean>> = {
  pick: saveShortcutConfig,
  area: saveAreaShortcutConfig,
  clear: saveClearShortcutConfig,
  screenshot: saveScreenshotShortcutConfig,
  panel: savePanelShortcutConfig,
};

interface Feedback {
  tone: FeedbackTone;
  message: string;
}

const feedbackClasses: Record<FeedbackTone, string> = {
  success: 'border-[#cfd9de] bg-[#f7f9f9] text-[#0f1419]',
  error: 'border-[#0f1419]/40 bg-[#f7f9f9] text-[#0f1419]',
  info: 'border-[#eff3f4] bg-[#f7f9f9] text-[#536471]',
};

function getExtensionVersion(): string {
  try {
    const manifest = browser.runtime?.getManifest?.();
    if (manifest?.version) return `V ${manifest.version}`;
  } catch {
    // ignore
  }
  return 'V 0.1.0';
}

export function App() {
  const [isMac] = useState(() => isMacPlatform());
  const [version] = useState(() => getExtensionVersion());
  const [saved, setSaved] = useState<Record<ShortcutAction, ShortcutConfig>>(() => ({
    pick: { ...DEFAULT_SHORTCUT },
    area: { ...DEFAULT_AREA_SHORTCUT },
    clear: { ...DEFAULT_CLEAR_SHORTCUT },
    screenshot: { ...DEFAULT_SCREENSHOT_SHORTCUT },
    panel: { ...DEFAULT_PANEL_SHORTCUT },
  }));
  const [loaded, setLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState<OptionsTabId>('shortcuts');
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [recordingPreview, setRecordingPreview] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [saving, setSaving] = useState(false);
  const [copyMode, setCopyMode] = useState<CopyMode>(DEFAULT_COPY_MODE);
  const [modeSaving, setModeSaving] = useState(false);
  const [modeFeedback, setModeFeedback] = useState<Feedback | null>(null);
  const modeButtonRefs = useRef<Record<CopyMode, HTMLButtonElement | null>>({
    normal: null,
    compact: null,
  });
  const [areaScope, setAreaScope] = useState<AreaSelectScope>(DEFAULT_AREA_SELECT_SCOPE);
  const [areaScopeSaving, setAreaScopeSaving] = useState(false);
  const [areaScopeFeedback, setAreaScopeFeedback] = useState<Feedback | null>(null);
  const areaScopeButtonRefs = useRef<Record<AreaSelectScope, HTMLButtonElement | null>>({
    'top-level': null,
    all: null,
  });
  const tabButtonRefs = useRef<Record<OptionsTabId, HTMLButtonElement | null>>({
    shortcuts: null,
    modes: null,
  });
  const examples = useMemo(() => buildCopyModeExamples(), []);

  // 读取已保存的快捷键、复制模式与范围选择策略；缺失或非法时回退默认值
  useEffect(() => {
    let cancelled = false;
    logger.log('options 开始加载配置');
    void (async () => {
      const [
        storedPick,
        storedArea,
        storedClear,
        storedScreenshot,
        storedPanel,
        storedCopyMode,
        storedAreaScope,
      ] = await Promise.all([
        SHORTCUT_LOADERS.pick(),
        SHORTCUT_LOADERS.area(),
        SHORTCUT_LOADERS.clear(),
        SHORTCUT_LOADERS.screenshot(),
        SHORTCUT_LOADERS.panel(),
        loadCopyMode(),
        loadAreaSelectScope(),
      ]);
      if (cancelled) {
        logger.log('options 配置加载已取消');
        return;
      }
      const normalizedScope = normalizeAreaSelectScope(storedAreaScope);
      logger.log('options 配置加载完成', {
        pick: storedPick ?? DEFAULT_SHORTCUT,
        area: storedArea ?? DEFAULT_AREA_SHORTCUT,
        clear: storedClear ?? DEFAULT_CLEAR_SHORTCUT,
        screenshot: storedScreenshot ?? DEFAULT_SCREENSHOT_SHORTCUT,
        panel: storedPanel ?? DEFAULT_PANEL_SHORTCUT,
        copyMode: storedCopyMode,
        areaSelectScope: normalizedScope,
        usedDefaults: {
          pick: !storedPick,
          area: !storedArea,
          clear: !storedClear,
          screenshot: !storedScreenshot,
          panel: !storedPanel,
        },
      });
      setSaved({
        pick: storedPick ?? { ...DEFAULT_SHORTCUT },
        area: storedArea ?? { ...DEFAULT_AREA_SHORTCUT },
        clear: storedClear ?? { ...DEFAULT_CLEAR_SHORTCUT },
        screenshot: storedScreenshot ?? { ...DEFAULT_SCREENSHOT_SHORTCUT },
        panel: storedPanel ?? { ...DEFAULT_PANEL_SHORTCUT },
      });
      setCopyMode(storedCopyMode);
      setAreaScope(normalizedScope);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const changeCopyMode = useCallback(async (next: CopyMode): Promise<void> => {
    if (next === copyMode || modeSaving) return;
    logger.log('changeCopyMode 开始', { from: copyMode, to: next });
    setModeSaving(true);
    const ok = await saveCopyMode(next);
    setModeSaving(false);
    logger.log('changeCopyMode 保存结果', { next, ok });
    if (ok) {
      setCopyMode(next);
      const label = COPY_MODE_OPTIONS.find((option) => option.value === next)?.title ?? next;
      setModeFeedback({
        tone: 'success',
        message: `已切换为${label}，所有已打开网页立即生效。`,
      });
    } else {
      setModeFeedback({ tone: 'error', message: '保存失败，请重试。' });
    }
  }, [copyMode, modeSaving]);

  const changeAreaScope = useCallback(async (next: AreaSelectScope): Promise<void> => {
    if (next === areaScope || areaScopeSaving) return;
    logger.log('changeAreaScope 开始', { from: areaScope, to: next });
    setAreaScopeSaving(true);
    const ok = await saveAreaSelectScope(next);
    setAreaScopeSaving(false);
    logger.log('changeAreaScope 保存结果', { next, ok });
    if (ok) {
      setAreaScope(next);
      const label = AREA_SCOPE_OPTIONS.find((option) => option.value === next)?.title ?? next;
      setAreaScopeFeedback({
        tone: 'success',
        message: `已切换为${label}，所有已打开网页立即生效。`,
      });
    } else {
      setAreaScopeFeedback({ tone: 'error', message: '保存失败，请重试。' });
    }
  }, [areaScope, areaScopeSaving]);

  const handleAreaScopeKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    current: AreaSelectScope,
  ): void => {
    const isNextKey = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const isPrevKey = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    if (!isNextKey && !isPrevKey) return;
    event.preventDefault();
    if (!loaded || areaScopeSaving) return;
    const currentIndex = AREA_SCOPE_OPTIONS.findIndex((option) => option.value === current);
    if (currentIndex < 0) return;
    const step = isNextKey ? 1 : -1;
    const nextOption =
      AREA_SCOPE_OPTIONS[
        (currentIndex + step + AREA_SCOPE_OPTIONS.length) % AREA_SCOPE_OPTIONS.length
      ];
    if (!nextOption) return;
    areaScopeButtonRefs.current[nextOption.value]?.focus();
    void changeAreaScope(nextOption.value);
  };

  const handleModeKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    current: CopyMode,
  ): void => {
    const isNextKey = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const isPrevKey = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    if (!isNextKey && !isPrevKey) return;
    event.preventDefault();
    if (!loaded || modeSaving) return;
    const currentIndex = COPY_MODE_OPTIONS.findIndex((option) => option.value === current);
    if (currentIndex < 0) return;
    const step = isNextKey ? 1 : -1;
    const nextOption =
      COPY_MODE_OPTIONS[
        (currentIndex + step + COPY_MODE_OPTIONS.length) % COPY_MODE_OPTIONS.length
      ];
    if (!nextOption) return;
    modeButtonRefs.current[nextOption.value]?.focus();
    void changeCopyMode(nextOption.value);
  };

  const commitShortcut = useCallback(
    async (
      action: ShortcutAction,
      candidate: ShortcutConfig,
      successMessage?: string,
    ): Promise<void> => {
      logger.log('commitShortcut 开始保存', { action, candidate });
      setSaving(true);
      const ok = await SHORTCUT_SAVERS[action](candidate);
      setSaving(false);
      logger.log('commitShortcut 保存结果', { action, ok });
      if (ok) {
        const next = { ...candidate };
        setSaved((previous) => ({ ...previous, [action]: next }));
        const item = SHORTCUT_ITEMS.find((entry) => entry.id === action);
        setFeedback({
          tone: 'success',
          message:
            successMessage ??
            `已保存「${item?.title ?? action}」为 ${formatShortcut(next, isMac)}，所有已打开网页立即生效。`,
        });
      } else {
        setFeedback({ tone: 'error', message: '保存失败，请重试。' });
      }
    },
    [isMac],
  );

  // 录制期间在 window 捕获阶段拦截按键，录制合法组合后立即自动保存生效
  useEffect(() => {
    if (!recording) return;

    const handleKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();

      if (event.key === 'Escape') {
        logger.log('录制快捷键：Esc 取消', { recording });
        setRecording(null);
        setRecordingPreview('');
        setFeedback(null);
        return;
      }
      if (event.repeat) return;

      if (isModifierCode(event.code)) {
        setRecordingPreview(formatModifierPreview(event, isMac));
        return;
      }

      setRecordingPreview('');
      if (event.isComposing) return;

      if (!isSupportedShortcutCode(event.code)) {
        logger.log('录制快捷键：不支持的按键', { code: event.code });
        setFeedback({
          tone: 'error',
          message: '不支持这个按键，请使用字母、数字或 F1–F12。',
        });
        return;
      }

      const candidate = shortcutFromKeyboardEvent(event);
      if (!candidate) {
        logger.log('录制快捷键：缺少主修饰键', { code: event.code });
        setFeedback({
          tone: 'error',
          message: '快捷键至少需要包含 Ctrl、Alt 或 Cmd 中的一个。',
        });
        return;
      }
      if (isReservedShortcut(candidate)) {
        logger.log('录制快捷键：浏览器/系统保留组合', { candidate });
        setFeedback({
          tone: 'error',
          message: '这个组合被浏览器或系统保留，按下后不会到达网页，请换一个。',
        });
        return;
      }
      if (isCommonEditingShortcut(candidate)) {
        logger.log('录制快捷键：常用编辑组合', { candidate });
        setFeedback({
          tone: 'error',
          message: '这个组合常用于复制、粘贴或撤销，会覆盖网页的基础操作，请换一个。',
        });
        return;
      }
      const duplicate = SHORTCUT_ITEMS.find(
        (item) => item.id !== recording && shortcutEquals(saved[item.id], candidate),
      );
      if (duplicate) {
        logger.log('录制快捷键：与已有快捷键冲突', {
          candidate,
          duplicateAction: duplicate.id,
        });
        setFeedback({
          tone: 'error',
          message: `这个组合已被「${duplicate.title}」使用，请换一个。`,
        });
        return;
      }

      const action = recording;
      logger.log('录制快捷键成功', { action, candidate });
      setRecording(null);
      setRecordingPreview('');
      void commitShortcut(action, candidate);
    };

    const handleKeyUp = (event: KeyboardEvent): void => {
      if (isModifierCode(event.code)) {
        // 阻止 Windows 下单独松开 Alt 触发浏览器菜单焦点
        event.preventDefault();
        setRecordingPreview(formatModifierPreview(event, isMac));
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
    };
  }, [recording, saved, isMac, commitShortcut]);

  const startRecording = (
    event: React.MouseEvent<HTMLButtonElement>,
    action: ShortcutAction,
  ): void => {
    logger.log('开始录制快捷键', { action });
    event.currentTarget.blur();
    setRecording(action);
    setRecordingPreview('');
    setFeedback(null);
  };

  const cancelRecording = (): void => {
    logger.log('取消录制快捷键', { recording });
    setRecording(null);
    setRecordingPreview('');
    setFeedback(null);
  };

  const changeTab = (next: OptionsTabId): void => {
    if (next === activeTab) return;
    logger.log('切换设置页 Tab', { from: activeTab, to: next });
    // 切换 Tab 时立即取消快捷键录制，避免键盘监听器继续拦截输入
    if (recording !== null) {
      cancelRecording();
    }
    setActiveTab(next);
  };

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    current: OptionsTabId,
  ): void => {
    const isNextKey = event.key === 'ArrowRight';
    const isPrevKey = event.key === 'ArrowLeft';
    if (!isNextKey && !isPrevKey) return;
    event.preventDefault();
    const currentIndex = OPTIONS_TABS.findIndex((tab) => tab.id === current);
    if (currentIndex < 0) return;
    const step = isNextKey ? 1 : -1;
    const nextTab =
      OPTIONS_TABS[(currentIndex + step + OPTIONS_TABS.length) % OPTIONS_TABS.length];
    if (!nextTab) return;
    tabButtonRefs.current[nextTab.id]?.focus();
    changeTab(nextTab.id);
  };

  const handleReset = async (action: ShortcutAction): Promise<void> => {
    if (saving) return;
    const item = SHORTCUT_ITEMS.find((entry) => entry.id === action);
    logger.log('恢复默认快捷键', { action, title: item?.title ?? action });
    setRecording(null);
    setRecordingPreview('');
    await commitShortcut(
      action,
      DEFAULT_SHORTCUTS[action],
      `已恢复「${item?.title ?? action}」默认快捷键（${formatShortcut(DEFAULT_SHORTCUTS[action], isMac)}），所有网页立即生效。`,
    );
  };

  const currentCopyModeTitle =
    COPY_MODE_OPTIONS.find((option) => option.value === copyMode)?.title ?? copyMode;
  const currentAreaScopeTitle =
    AREA_SCOPE_OPTIONS.find((option) => option.value === areaScope)?.title ?? areaScope;
  const shortcutSummary = SHORTCUT_ITEMS.map((item) =>
    formatShortcutCompact(saved[item.id], isMac),
  ).join(' / ');

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-4 px-4 py-6 font-sans text-[#0f1419] sm:px-6 lg:px-8 lg:py-8">
      {/* 顶部标题栏：品牌、说明与当前生效状态概览 */}
      <header
        className={`flex flex-col gap-4 rounded-2xl border border-[#eff3f4] bg-white px-5 py-4 md:flex-row md:items-center md:justify-between ${CARD_SHADOW}`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <BrandLogoBadge size={40} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[18px] font-semibold leading-tight tracking-tight text-[#0f1419]">
                {PRODUCT_NAME}
              </h1>
              <span className="rounded-full border border-[#eff3f4] bg-[#f7f9f9] px-2 py-0.5 text-[11px] font-medium text-[#536471]">
                设置
              </span>
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[#536471]">
              可视化选择网页元素，组合成可直接交给 AI 的提示词；以下设置保存后立即生效。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 md:justify-end">
          <button
            type="button"
            onClick={() => changeTab('modes')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#eff3f4] bg-[#f7f9f9] px-3 py-1 text-[11.5px] font-medium text-[#0f1419] transition-colors hover:border-[#cfd9de]"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#0f1419]" />
            复制模式：{currentCopyModeTitle}
          </button>
          <button
            type="button"
            onClick={() => changeTab('modes')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#eff3f4] bg-[#f7f9f9] px-3 py-1 text-[11.5px] text-[#536471] transition-colors hover:border-[#cfd9de]"
          >
            框选范围：<span className="font-medium text-[#0f1419]">{currentAreaScopeTitle}</span>
          </button>
          <button
            type="button"
            onClick={() => changeTab('shortcuts')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#eff3f4] bg-[#f7f9f9] px-3 py-1 text-[11.5px] text-[#536471] transition-colors hover:border-[#cfd9de]"
          >
            快捷键：
            <span className="font-mono font-medium text-[#0f1419]">{shortcutSummary}</span>
          </button>
          <span className="rounded-full border border-[#eff3f4] bg-white px-2.5 py-1 font-mono text-[11px] text-[#536471]">
            {version}
          </span>
        </div>
      </header>

      {/* 双 Tab 导航：快捷键设置 / 提示词与选择模式 */}
      <div
        role="tablist"
        aria-label="设置分类"
        className={`flex w-full items-center gap-1 rounded-2xl border border-[#eff3f4] bg-white p-1 sm:w-auto sm:self-start ${CARD_SHADOW}`}
      >
        {OPTIONS_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={tab.controls}
              tabIndex={active ? 0 : -1}
              ref={(node) => {
                tabButtonRefs.current[tab.id] = node;
              }}
              onClick={() => changeTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
              className={[
                'flex-1 cursor-pointer rounded-xl px-4 py-2 text-[13px] font-medium transition-colors sm:flex-none',
                active
                  ? 'bg-[#0f1419] text-white'
                  : 'text-[#536471] hover:bg-[#0f1419]/[0.05] hover:text-[#0f1419]',
              ].join(' ')}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'shortcuts' && (
        <div
          role="tabpanel"
          id="panel-shortcuts"
          aria-labelledby="tab-shortcuts"
          className="flex flex-col gap-4"
        >
      {/* 区块一：快捷键（2 列网格，窄屏回落单列） */}
      <section
        className={`overflow-hidden rounded-2xl border border-[#eff3f4] bg-white ${CARD_SHADOW}`}
      >
        <div className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#eff3f4] bg-[#f7f9f9] text-[#0f1419]">
                <KeyboardIcon />
              </span>
              <h2 className="text-[14px] font-semibold text-[#0f1419]">元素选择快捷键</h2>
            </div>
            <span className="text-[11.5px] text-[#536471]">
              默认 {SHORTCUT_ITEMS.map((item) => formatShortcutCompact(item.defaultValue, isMac)).join(' / ')}
            </span>
          </div>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#536471]">
            可分别为「选择页面元素」「范围选择（拖拽框选）」「清空输入框」「保存上一个选中元素截图」「呼出/收起输入框面板」录制快捷键，保存后在任意网页立即生效。
          </p>

          <div className="vpb-shortcut-grid mt-4" data-shortcut-grid="">
            {SHORTCUT_ITEMS.map((item) => {
              const config = saved[item.id];
              const isRecording = recording === item.id;
              const isDefault = shortcutEquals(config, item.defaultValue);
              return (
                <div
                  key={item.id}
                  data-shortcut-action={item.id}
                  className="flex h-full min-w-0 flex-col rounded-xl border border-[#eff3f4] bg-white p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="min-w-0 text-[13px] font-semibold text-[#0f1419]">{item.title}</h3>
                    <span className="shrink-0 text-[11px] text-[#536471]">
                      默认 {formatShortcut(item.defaultValue, isMac)}
                    </span>
                  </div>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-[#536471]">
                    {item.description}
                  </p>

                  {/* 快捷键显示 / 原地录制框 */}
                  <div
                    className={[
                      'mt-3 flex min-h-[50px] items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 transition-colors',
                      isRecording
                        ? 'border-[#0f1419] bg-white shadow-[0_0_0_1px_#0f1419]'
                        : 'border-[#eff3f4] bg-[#f7f9f9]',
                    ].join(' ')}
                    aria-live="polite"
                  >
                    {isRecording ? (
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#0f1419]" />
                        <span className="text-[13px] font-medium text-[#0f1419]">
                          {recordingPreview || '请直接按下新的快捷键组合…'}
                        </span>
                      </div>
                    ) : (
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {getShortcutParts(config, isMac).map((part, index) => (
                          <Fragment key={`${item.id}-${part}-${index}`}>
                            {index > 0 && <span className="text-xs text-[#536471]">+</span>}
                            <kbd className="rounded-lg border border-[#cfd9de] bg-white px-2 py-1 font-mono text-[12.5px] font-medium text-[#0f1419] shadow-[0_1px_0_#cfd9de]">
                              {part}
                            </kbd>
                          </Fragment>
                        ))}
                      </div>
                    )}

                    <span className="shrink-0 text-[11px] text-[#536471]">
                      {isRecording ? 'Esc 取消' : '按下即保存'}
                    </span>
                  </div>

                  {/* 按钮组：黑主按钮 + 白描边次按钮 */}
                  <div className="mt-auto flex flex-wrap items-center gap-2.5 pt-3">
                    {isRecording ? (
                      <button
                        type="button"
                        onClick={cancelRecording}
                        className="h-9 cursor-pointer rounded-full border border-[#0f1419] bg-white px-5 text-[13px] font-semibold text-[#0f1419] transition-colors hover:bg-[#0f1419]/[0.06]"
                      >
                        取消录制
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(event) => startRecording(event, item.id)}
                        disabled={!loaded || saving}
                        className="h-9 cursor-pointer rounded-full bg-[#0f1419] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#272c30] active:bg-[#3e4144] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        修改快捷键
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleReset(item.id)}
                      disabled={!loaded || recording !== null || saving || isDefault}
                      className="h-9 cursor-pointer rounded-full border border-[#cfd9de] bg-white px-5 text-[13px] font-medium text-[#0f1419] transition-colors hover:border-[#b8c4ca] hover:bg-[#0f1419]/[0.05] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      恢复默认
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {feedback && (
            <div
              role="status"
              aria-live="polite"
              className={[
                'mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] leading-relaxed',
                feedbackClasses[feedback.tone],
              ].join(' ')}
            >
              <span
                className={[
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  feedback.tone === 'error' ? 'bg-[#0f1419]' : 'bg-[#536471]',
                ].join(' ')}
              />
              <span>{feedback.message}</span>
            </div>
          )}
        </div>
      </section>

      {/* 使用说明与限制：精简提示，收拢在快捷键 Tab 底部 */}
      <section
        className={`overflow-hidden rounded-2xl border border-[#eff3f4] bg-white text-[12px] leading-relaxed text-[#536471] ${CARD_SHADOW}`}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 md:divide-x md:divide-[#eff3f4]">
          <div className="p-4">
            <h2 className="text-[13px] font-semibold text-[#0f1419]">操作方式</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-4">
              <li>按下元素选择快捷键直接进入选择模式，点击页面元素后在下方展开输入框。</li>
              <li>按下范围选择快捷键后按住鼠标左键拖拽框选元素；再次按下或按 Esc 退出。</li>
              <li>按下呼出/收起输入框面板快捷键可直接显示并聚焦输入框，再次按下收起（选择态同时退出）。</li>
              <li>输入框按 Enter 直接复制并关闭（Shift + Enter 换行）；普通编辑态按 Esc 关闭。</li>
            </ul>
          </div>
          <div className="border-t border-[#eff3f4] p-4 md:border-t-0">
            <h2 className="text-[13px] font-semibold text-[#0f1419]">限制与建议</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-4">
              <li>至少包含 Ctrl、Alt 或 Cmd 之一，支持字母、数字与 F1–F12，五个功能不能重复。</li>
              <li>浏览器内部页面、扩展商店、PDF 页面及内嵌 iframe 中无法触发。</li>
              <li>Windows 上 Alt + Shift 可能与输入法切换冲突，建议改用 Alt + Q / Alt + 1 等组合。</li>
            </ul>
          </div>
        </div>
        <footer className="border-t border-[#eff3f4] bg-[#f7f9f9] px-4 py-2 text-[11.5px] text-[#536471]">
          快捷键与提示词模式仅保存在本地浏览器（chrome.storage.local），不会上传任何数据。
        </footer>
      </section>
        </div>
      )}

      {activeTab === 'modes' && (
        <div
          role="tabpanel"
          id="panel-modes"
          aria-labelledby="tab-modes"
          className="flex flex-col gap-4"
        >
      {/* 复制模式与真实示例对比 */}
      <section
        data-vpb-copy-mode-section=""
        className={`overflow-hidden rounded-2xl border border-[#eff3f4] bg-white ${CARD_SHADOW}`}
      >
        <div className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#eff3f4] bg-[#f7f9f9] text-[#0f1419]">
                <CopyIcon />
              </span>
              <h2 className="text-[14px] font-semibold text-[#0f1419]">复制模式</h2>
            </div>
            <span className="text-[11.5px] text-[#536471]">选择即保存</span>
          </div>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#536471]">
            选择复制提示词时的内容格式，保存后编辑器复制按钮、Enter 键复制与 Popup 复制统一生效。
          </p>

          <div
            role="radiogroup"
            aria-label="复制模式"
            className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2"
          >
            {COPY_MODE_OPTIONS.map((option) => {
              const selected = copyMode === option.value;
              const locked = !loaded || modeSaving;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-disabled={locked}
                  tabIndex={selected ? 0 : -1}
                  disabled={!loaded}
                  ref={(node) => {
                    modeButtonRefs.current[option.value] = node;
                  }}
                  onClick={() => {
                    if (locked) return;
                    void changeCopyMode(option.value);
                  }}
                  onKeyDown={(event) => handleModeKeyDown(event, option.value)}
                  className={[
                    'flex flex-col items-start gap-2.5 rounded-xl border p-4 text-left transition-all',
                    locked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                    selected
                      ? 'border-[#0f1419] bg-white shadow-[0_0_0_1px_#0f1419,0_6px_18px_rgba(15,20,25,0.06)]'
                      : locked
                        ? 'border-[#eff3f4] bg-[#f7f9f9]'
                        : 'border-[#eff3f4] bg-[#f7f9f9] hover:border-[#cfd9de] hover:bg-white',
                  ].join(' ')}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-[#0f1419]">
                        {option.title}
                      </span>
                      {option.hint && (
                        <span
                          className={[
                            'rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                            selected
                              ? 'bg-[#0f1419]/[0.06] text-[#0f1419]'
                              : 'border border-[#eff3f4] bg-white text-[#536471]',
                          ].join(' ')}
                        >
                          {option.hint}
                        </span>
                      )}
                    </span>
                    {selected && (
                      <span className="rounded-full bg-[#0f1419] px-2 py-0.5 text-[10.5px] font-medium text-white">
                        已选
                      </span>
                    )}
                  </span>
                  <span className="text-[12px] leading-relaxed text-[#536471]">
                    {option.description}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {option.features.map((feature) => (
                      <span
                        key={feature}
                        className={[
                          'rounded-md border px-2 py-0.5 text-[11px] font-medium',
                          selected
                            ? 'border-[#0f1419]/15 bg-[#0f1419]/[0.05] text-[#0f1419]'
                            : 'border-[#eff3f4] bg-white text-[#536471]',
                        ].join(' ')}
                      >
                        {feature}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>

          {modeFeedback && (
            <div
              role="status"
              aria-live="polite"
              className={[
                'mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] leading-relaxed',
                feedbackClasses[modeFeedback.tone],
              ].join(' ')}
            >
              <span
                className={[
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  modeFeedback.tone === 'error' ? 'bg-[#0f1419]' : 'bg-[#536471]',
                ].join(' ')}
              />
              <span>{modeFeedback.message}</span>
            </div>
          )}
        </div>

        {/* 选择信息示例：两种模式真实复制文本左右对比 */}
        <div className="border-t border-[#eff3f4] bg-[#fbfcfc] p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[13.5px] font-semibold text-[#0f1419]">选择信息示例</h3>
                <span className="rounded-full border border-[#eff3f4] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#536471]">
                  真实复制文本
                </span>
              </div>
              <p className="mt-1 text-[12px] leading-relaxed text-[#536471]">
                使用同一组商品卡片元素与修改说明，展示两种模式实际复制到剪贴板的完整内容。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-[#eff3f4] bg-white px-2.5 py-1 font-mono text-[11px] text-[#536471]">
                详细 {examples.normal.charCount} 字符
              </span>
              <span className="rounded-full border border-[#eff3f4] bg-white px-2.5 py-1 font-mono text-[11px] text-[#536471]">
                简洁 {examples.compact.charCount} 字符
              </span>
              <span className="rounded-full bg-[#0f1419] px-2.5 py-1 font-mono text-[11px] font-medium text-white">
                省约 {examples.savedPercent}% 字符
              </span>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 items-start gap-3.5 lg:grid-cols-2">
            {(['normal', 'compact'] as const).map((mode) => {
              const example = examples[mode];
              const active = copyMode === mode;
              const title = mode === 'normal' ? '详细模式复制示例' : '简洁模式复制示例';
              return (
                <article
                  key={mode}
                  data-copy-mode-example={mode}
                  data-active={active ? 'true' : 'false'}
                  aria-label={title}
                  className={[
                    'flex min-w-0 flex-col overflow-hidden rounded-xl border transition-colors',
                    active
                      ? 'border-[#0f1419] bg-white shadow-[0_0_0_1px_#0f1419,0_6px_18px_rgba(15,20,25,0.06)]'
                      : 'border-[#eff3f4] bg-[#f7f9f9]',
                  ].join(' ')}
                >
                  <div
                    className={[
                      'flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3',
                      active ? 'border-[#eff3f4] bg-white' : 'border-[#eff3f4] bg-[#f7f9f9]',
                    ].join(' ')}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={[
                            'h-2 w-2 shrink-0 rounded-full',
                            active ? 'bg-[#0f1419]' : 'bg-[#cfd9de]',
                          ].join(' ')}
                        />
                        <h4 className="text-[12.5px] font-semibold text-[#0f1419]">{title}</h4>
                      </div>
                      <p className="mt-1 text-[11.5px] leading-relaxed text-[#536471]">
                        {mode === 'normal'
                          ? '页面路径 + 默认 HTML + 单行紧凑 CSS'
                          : '页面路径 + 一层闭合 HTML，无 CSS / 无空行'}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {active ? (
                        <span className="rounded-full bg-[#0f1419] px-2.5 py-0.5 text-[10.5px] font-medium text-white">
                          当前生效
                        </span>
                      ) : (
                        <>
                          <span className="rounded-full border border-[#cfd9de] bg-white px-2.5 py-0.5 text-[10.5px] font-medium text-[#536471]">
                            对比参考
                          </span>
                          <button
                            type="button"
                            onClick={() => void changeCopyMode(mode)}
                            disabled={!loaded || modeSaving}
                            className="h-7 cursor-pointer rounded-full border border-[#cfd9de] bg-white px-2.5 text-[11px] font-medium text-[#0f1419] transition-colors hover:border-[#b8c4ca] hover:bg-[#0f1419]/[0.05] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            切换为此模式
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
                    <span className="rounded-full border border-[#eff3f4] bg-white px-2.5 py-0.5 font-mono text-[11px] text-[#536471]">
                      字符数：{example.charCount}
                    </span>
                    {mode === 'compact' ? (
                      <span className="rounded-full border border-[#0f1419]/15 bg-[#0f1419]/[0.05] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#0f1419]">
                        省约 {examples.savedPercent}% 字符
                      </span>
                    ) : (
                      <span className="rounded-full border border-[#eff3f4] bg-white px-2.5 py-0.5 text-[11px] text-[#536471]">
                        基准
                      </span>
                    )}
                  </div>

                  <div className="p-3.5 pt-3">
                    <pre
                      className={[
                        'vpb-example-pre m-0 max-h-60 max-w-full overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words rounded-lg border px-3 py-2.5 font-mono text-[11.5px] leading-relaxed [overflow-wrap:anywhere]',
                        active
                          ? 'border-[#eff3f4] bg-[#f7f9f9] text-[#0f1419]'
                          : 'border-[#eff3f4] bg-white text-[#536471]',
                      ].join(' ')}
                    >
                      {example.text}
                    </pre>

                    {mode === 'compact' && (
                      <div
                        className={[
                          'mt-3 rounded-lg border border-[#eff3f4] px-3.5 py-3',
                          active ? 'bg-[#f7f9f9]' : 'bg-white',
                        ].join(' ')}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11.5px] font-semibold text-[#0f1419]">
                            精简变化摘要
                          </p>
                          <span className="font-mono text-[10.5px] text-[#536471]">
                            -{examples.savedPercent}%
                          </span>
                        </div>
                        <ul className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-[#536471]">
                          <li className="flex gap-2">
                            <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-[#0f1419]/40" />
                            <span>去除 CSS 样式与内联 style 属性</span>
                          </li>
                          <li className="flex gap-2">
                            <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-[#0f1419]/40" />
                            <span>4 层嵌套收拢为 1 层闭合标签，深层用 … 省略</span>
                          </li>
                          <li className="flex gap-2">
                            <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-[#0f1419]/40" />
                            <span>
                              消除空行与多余空白，减少约 {examples.savedPercent}% 字符
                            </span>
                          </li>
                        </ul>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* 区块二：范围选择（拖拽框选）的元素命中范围 */}
      <section
        data-vpb-area-scope-section=""
        className={`overflow-hidden rounded-2xl border border-[#eff3f4] bg-white ${CARD_SHADOW}`}
      >
        <div className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#eff3f4] bg-[#f7f9f9] text-[#0f1419]">
                <AreaScopeIcon />
              </span>
              <h2 className="text-[14px] font-semibold text-[#0f1419]">框选元素范围</h2>
            </div>
            <span className="text-[11.5px] text-[#536471]">选择即保存</span>
          </div>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#536471]">
            使用范围选择模式（拖拽框选页面元素）时，决定选区命中的元素以何种层级策略加入输入框。
          </p>

          <div
            role="radiogroup"
            aria-label="框选元素范围"
            className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2"
          >
            {AREA_SCOPE_OPTIONS.map((option) => {
              const selected = areaScope === option.value;
              const locked = !loaded || areaScopeSaving;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-disabled={locked}
                  tabIndex={selected ? 0 : -1}
                  disabled={!loaded}
                  ref={(node) => {
                    areaScopeButtonRefs.current[option.value] = node;
                  }}
                  onClick={() => {
                    if (locked) return;
                    void changeAreaScope(option.value);
                  }}
                  onKeyDown={(event) => handleAreaScopeKeyDown(event, option.value)}
                  className={[
                    'flex flex-col items-start gap-2.5 rounded-xl border p-4 text-left transition-all',
                    locked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                    selected
                      ? 'border-[#0f1419] bg-white shadow-[0_0_0_1px_#0f1419,0_6px_18px_rgba(15,20,25,0.06)]'
                      : locked
                        ? 'border-[#eff3f4] bg-[#f7f9f9]'
                        : 'border-[#eff3f4] bg-[#f7f9f9] hover:border-[#cfd9de] hover:bg-white',
                  ].join(' ')}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-[#0f1419]">
                        {option.title}
                      </span>
                      {option.hint && (
                        <span
                          className={[
                            'rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                            selected
                              ? 'bg-[#0f1419]/[0.06] text-[#0f1419]'
                              : 'border border-[#eff3f4] bg-white text-[#536471]',
                          ].join(' ')}
                        >
                          {option.hint}
                        </span>
                      )}
                    </span>
                    {selected && (
                      <span className="rounded-full bg-[#0f1419] px-2 py-0.5 text-[10.5px] font-medium text-white">
                        已选
                      </span>
                    )}
                  </span>
                  <span className="text-[12px] leading-relaxed text-[#536471]">
                    {option.description}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {option.features.map((feature) => (
                      <span
                        key={feature}
                        className={[
                          'rounded-md border px-2 py-0.5 text-[11px] font-medium',
                          selected
                            ? 'border-[#0f1419]/15 bg-[#0f1419]/[0.05] text-[#0f1419]'
                            : 'border-[#eff3f4] bg-white text-[#536471]',
                        ].join(' ')}
                      >
                        {feature}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>

          {areaScope === 'all' && (
            <div
              role="note"
              data-vpb-area-scope-tip=""
              className="mt-4 flex items-start gap-2 rounded-xl border border-[#0f1419]/25 bg-[#f7f9f9] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#0f1419]"
            >
              <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#0f1419]" />
              <span>
                选择包含所有元素可能会选中过多冗余元素（建议多数场景使用“仅包含父元素”）。
              </span>
            </div>
          )}

          {areaScopeFeedback && (
            <div
              role="status"
              aria-live="polite"
              className={[
                'mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] leading-relaxed',
                feedbackClasses[areaScopeFeedback.tone],
              ].join(' ')}
            >
              <span
                className={[
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  areaScopeFeedback.tone === 'error' ? 'bg-[#0f1419]' : 'bg-[#536471]',
                ].join(' ')}
              />
              <span>{areaScopeFeedback.message}</span>
            </div>
          )}
        </div>
      </section>
        </div>
      )}
    </main>
  );
}

function formatModifierPreview(event: KeyboardEvent, isMac: boolean): string {
  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push(isMac ? 'Option' : 'Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push(isMac ? 'Cmd' : 'Meta');
  if (parts.length === 0) return '';
  parts.push('…');
  return parts.join(' + ');
}

function AreaScopeIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 8V5a1 1 0 011-1h3" />
      <path d="M16 4h3a1 1 0 011 1v3" />
      <path d="M20 16v3a1 1 0 01-1 1h-3" />
      <path d="M8 20H5a1 1 0 01-1-1v-3" />
      <rect x="8" y="8" width="8" height="8" rx="1" strokeDasharray="2 2" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
    </svg>
  );
}

function KeyboardIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h8" />
    </svg>
  );
}
