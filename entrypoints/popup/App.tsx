import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { BrandLogoBadge } from '../../core/brand-logo';
import { PRODUCT_NAME } from '../../core/constants';
import { createLogger } from '../../core/logger';
import {
  DEFAULT_SHORTCUT,
  formatShortcutCompact,
  isMacPlatform,
  normalizeShortcut,
} from '../../core/shortcut';
import { loadShortcutConfig, STORAGE_KEYS } from '../../core/storage';
import type { AppMode } from '../../core/types';
import {
  fetchPageMode,
  triggerCopyAction,
  triggerOpenSettingsAction,
  triggerPickAction,
  type PopupActionResult,
  type PopupFeedback,
  type PopupFeedbackTone,
} from './actions';

const logger = createLogger('popup');
const FEEDBACK_DURATION_MS = 2800;

const feedbackToneClasses: Record<PopupFeedbackTone, string> = {
  success: 'border-[#cfd9de] bg-[#f7f9f9] text-[#0f1419]',
  info: 'border-[#eff3f4] bg-[#f7f9f9] text-[#536471]',
  error: 'border-[#0f1419]/35 bg-[#f7f9f9] text-[#0f1419]',
};

function getExtensionVersion(): string {
  try {
    const manifest = browser.runtime?.getManifest?.();
    if (manifest?.version) return `V ${manifest.version}`;
  } catch {
    // 测试环境中可能未 mock getManifest
  }
  return 'V 0.1.0';
}

export function App() {
  const [mode, setMode] = useState<AppMode | null>(null);
  const [feedback, setFeedback] = useState<PopupFeedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [version] = useState(() => getExtensionVersion());
  const [shortcutLabel, setShortcutLabel] = useState(() =>
    formatShortcutCompact(DEFAULT_SHORTCUT, isMacPlatform()),
  );
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFeedback = useCallback((next: PopupFeedback) => {
    setFeedback(next);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setFeedback(null);
      feedbackTimerRef.current = null;
    }, FEEDBACK_DURATION_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  // 静默同步当前页面状态（不自动打开编辑器）
  useEffect(() => {
    let cancelled = false;
    void fetchPageMode().then((pageMode) => {
      logger.log('popup 静默同步页面模式', { pageMode });
      if (!cancelled) setMode(pageMode);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 读取当前生效的快捷键，并监听设置页保存后的即时变更
  useEffect(() => {
    let cancelled = false;
    const isMac = isMacPlatform();
    void loadShortcutConfig().then((stored) => {
      if (cancelled) return;
      logger.log('popup 加载快捷键配置', { hasStored: Boolean(stored) });
      setShortcutLabel(formatShortcutCompact(stored ?? DEFAULT_SHORTCUT, isMac));
    });

    const onChanged = browser.storage?.onChanged;
    if (!onChanged?.addListener) {
      return () => {
        cancelled = true;
      };
    }

    const handleStorageChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ): void => {
      if (areaName !== 'local') return;
      const change = changes[STORAGE_KEYS.shortcut];
      if (!change) return;
      logger.log('popup 快捷键配置变化', { hasNewValue: Boolean(change.newValue) });
      setShortcutLabel(formatShortcutCompact(normalizeShortcut(change.newValue), isMac));
    };

    onChanged.addListener(handleStorageChange);
    return () => {
      cancelled = true;
      onChanged.removeListener(handleStorageChange);
    };
  }, []);

  const runAction = useCallback(
    async (action: () => Promise<PopupActionResult>) => {
      if (busy) return;
      logger.log('popup 执行操作开始');
      setBusy(true);
      try {
        const result = await action();
        logger.log('popup 执行操作结果', {
          ok: result.ok,
          mode: result.mode ?? null,
          shouldClose: result.shouldClose,
          feedback: result.feedback ?? null,
        });
        if (result.mode) setMode(result.mode);
        if (result.shouldClose) {
          window.close();
          return;
        }
        if (result.feedback) showFeedback(result.feedback);
      } finally {
        setBusy(false);
      }
    },
    [busy, showFeedback],
  );

  const isSelecting = mode === 'selecting';

  return (
    <main className="w-[256px] select-none bg-white font-sans text-[#0f1419]">
      <div className="px-4 pb-4 pt-3.5">
        {/* 顶部栏：X 风格 Z 品牌徽标 + 标题 + 轻状态胶囊 */}
        <header className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BrandLogoBadge size={24} />
            <span className="text-[13.5px] font-semibold tracking-tight text-[#0f1419]">
              {PRODUCT_NAME}
            </span>
          </div>
          <span
            className={[
              'rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-tight',
              isSelecting
                ? 'border-[#0f1419] bg-[#0f1419] text-white'
                : 'border-[#eff3f4] bg-[#f7f9f9] text-[#536471]',
            ].join(' ')}
          >
            {isSelecting ? '选择中' : '就绪'}
          </span>
        </header>

        {/* 主功能区：选择元素默认白色、选择中黑色；复制提示词为黑色 */}
        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(() => triggerPickAction(mode))}
            className={[
              'flex h-11 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-[13.5px] font-semibold tracking-tight transition-colors disabled:cursor-not-allowed disabled:opacity-50',
              isSelecting
                ? 'bg-[#0f1419] text-white hover:bg-[#272c30] active:bg-[#3e4144]'
                : 'border border-[#cfd9de] bg-white text-[#0f1419] hover:border-[#b8c4ca] hover:bg-[#0f1419]/[0.05] active:bg-[#0f1419]/[0.1]',
            ].join(' ')}
          >
            <span>{isSelecting ? '退出选择' : '选择元素'}</span>
            <span
              className={[
                'text-[12px] font-medium',
                isSelecting ? 'text-white/75' : 'text-[#536471]',
              ].join(' ')}
            >
              ({shortcutLabel})
            </span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(() => triggerCopyAction())}
            className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#0f1419] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#272c30] active:bg-[#3e4144] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CopyIcon />
            <span>复制提示词</span>
          </button>
        </div>

        {/* 临时状态/错误提示框（圆润胶囊卡片，平时不占高度） */}
        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className={[
              'mt-3 flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-[12px] leading-snug',
              feedbackToneClasses[feedback.tone],
            ].join(' ')}
          >
            <span
              className={[
                'h-1.5 w-1.5 shrink-0 rounded-full',
                feedback.tone === 'error' ? 'bg-[#0f1419]' : 'bg-[#536471]',
              ].join(' ')}
            />
            <span className="min-w-0 break-words">{feedback.message}</span>
          </div>
        )}
      </div>

      {/* 底部独立工具栏：左设置右版本号 */}
      <footer className="flex items-center justify-between border-t border-[#eff3f4] bg-[#f7f9f9] px-3.5 py-2 text-[12px] text-[#536471]">
        <button
          type="button"
          disabled={busy}
          onClick={() => void runAction(() => triggerOpenSettingsAction())}
          className="flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 font-medium text-[#0f1419] transition-colors hover:bg-[#0f1419]/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <SettingsIcon />
          <span>设置</span>
        </button>
        <span className="pr-1 font-mono text-[11px] text-[#536471]">{version}</span>
      </footer>
    </main>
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
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
    </svg>
  );
}

function SettingsIcon() {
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
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33h.08a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82v.08a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" />
    </svg>
  );
}
