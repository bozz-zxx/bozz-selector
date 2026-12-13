import { useCallback, useEffect, useRef, useState } from 'react';
import { PRODUCT_NAME } from '../../core/constants';
import { DEFAULT_SHORTCUT, formatShortcut, isMacPlatform } from '../../core/shortcut';
import { loadShortcutConfig } from '../../core/storage';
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

const FEEDBACK_DURATION_MS = 2400;

const feedbackToneClasses: Record<PopupFeedbackTone, string> = {
  success: 'border-emerald-500/30 bg-emerald-950/40 text-emerald-300',
  info: 'border-neutral-700/60 bg-neutral-800/75 text-neutral-300',
  error: 'border-red-500/35 bg-red-950/40 text-red-300',
};

export function App() {
  const [mode, setMode] = useState<AppMode | null>(null);
  const [feedback, setFeedback] = useState<PopupFeedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [shortcutLabel, setShortcutLabel] = useState(() =>
    formatShortcut(DEFAULT_SHORTCUT, isMacPlatform()),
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

  // 静默同步当前页面状态（不自动打开编辑器，也不展示常驻状态提示）
  useEffect(() => {
    let cancelled = false;
    void fetchPageMode().then((pageMode) => {
      if (!cancelled) setMode(pageMode);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 读取当前生效的快捷键（默认 Alt + Shift + X）
  useEffect(() => {
    let cancelled = false;
    void loadShortcutConfig().then((stored) => {
      if (cancelled) return;
      setShortcutLabel(formatShortcut(stored ?? DEFAULT_SHORTCUT, isMacPlatform()));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const runAction = useCallback(
    async (action: () => Promise<PopupActionResult>) => {
      if (busy) return;
      setBusy(true);
      try {
        const result = await action();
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
    <main className="w-[228px] select-none bg-[#16171d] p-3 font-sans text-neutral-200">
      <header className="flex items-center gap-2 px-0.5">
        <span className="h-2 w-2 shrink-0 rounded-full bg-sky-500 shadow-[0_0_6px_rgba(59,130,246,0.85)]" />
        <h1 className="text-[13px] font-semibold tracking-tight text-neutral-100">
          {PRODUCT_NAME}
        </h1>
      </header>

      <div className="mt-3 flex flex-col gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void runAction(() => triggerPickAction(mode))}
          className={[
            'flex min-h-[54px] w-full flex-col items-center justify-center gap-0.5 rounded-lg px-3 py-2 text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50',
            isSelecting
              ? 'bg-sky-500 shadow-[0_4px_16px_rgba(14,165,233,0.35)] ring-1 ring-sky-300/60 hover:bg-sky-400 active:bg-sky-600'
              : 'bg-sky-600 shadow-[0_4px_14px_rgba(2,132,199,0.28)] hover:bg-sky-500 active:bg-sky-700',
          ].join(' ')}
        >
          <span className="flex items-center gap-1.5 text-[13.5px] font-semibold tracking-tight">
            <CrosshairIcon />
            <span>{isSelecting ? '退出选择' : '选择元素'}</span>
          </span>
          <span className="text-[10.5px] font-normal text-sky-100/75">
            {isSelecting ? `选择中 · ${shortcutLabel}` : shortcutLabel}
          </span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void runAction(() => triggerCopyAction())}
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-neutral-700/70 bg-neutral-800/75 px-3 text-[12.5px] font-medium text-neutral-200 transition-colors hover:bg-neutral-700/75 hover:text-white active:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CopyIcon />
          <span>复制</span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void runAction(() => triggerOpenSettingsAction())}
          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-neutral-800/90 bg-neutral-900/50 px-3 text-[12px] font-medium text-neutral-400 transition-colors hover:border-neutral-700/70 hover:bg-neutral-800/60 hover:text-neutral-200 active:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <SettingsIcon />
          <span>设置</span>
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className={[
            'mt-2.5 rounded-md border px-2.5 py-1.5 text-center text-[11px] leading-snug',
            feedbackToneClasses[feedback.tone],
          ].join(' ')}
        >
          {feedback.message}
        </div>
      )}
    </main>
  );
}

function CrosshairIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="5" />
      <line x1="12" y1="2" x2="12" y2="6" />
      <line x1="12" y1="18" x2="12" y2="22" />
      <line x1="2" y1="12" x2="6" y2="12" />
      <line x1="18" y1="12" x2="22" y2="12" />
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
