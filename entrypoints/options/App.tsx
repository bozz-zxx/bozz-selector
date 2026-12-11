import { Fragment, useEffect, useState } from 'react';
import {
  DEFAULT_SHORTCUT,
  formatShortcut,
  getShortcutParts,
  isCommonEditingShortcut,
  isMacPlatform,
  isModifierCode,
  isReservedShortcut,
  isSupportedShortcutCode,
  shortcutEquals,
  shortcutFromKeyboardEvent,
} from '../../core/shortcut';
import { loadShortcutConfig, saveShortcutConfig } from '../../core/storage';
import type { ShortcutConfig } from '../../core/types';

type FeedbackTone = 'success' | 'error' | 'info';

interface Feedback {
  tone: FeedbackTone;
  message: string;
}

const feedbackClasses: Record<FeedbackTone, string> = {
  success: 'border-emerald-500/30 bg-emerald-950/30 text-emerald-300',
  error: 'border-red-500/40 bg-red-950/40 text-red-300',
  info: 'border-sky-500/30 bg-sky-950/30 text-sky-300',
};

export function App() {
  const [isMac] = useState(() => isMacPlatform());
  const [saved, setSaved] = useState<ShortcutConfig>(DEFAULT_SHORTCUT);
  const [draft, setDraft] = useState<ShortcutConfig>(DEFAULT_SHORTCUT);
  const [loaded, setLoaded] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingPreview, setRecordingPreview] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [saving, setSaving] = useState(false);

  // 读取已保存的快捷键；缺失或非法时回退默认值
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await loadShortcutConfig();
      if (cancelled) return;
      const config = stored ?? { ...DEFAULT_SHORTCUT };
      setSaved(config);
      setDraft(config);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 录制期间在 window 捕获阶段拦截按键，避免触发页面自身的快捷键
  useEffect(() => {
    if (!recording) return;

    const handleKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();

      if (event.key === 'Escape') {
        setRecording(false);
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
        setFeedback({
          tone: 'error',
          message: '不支持这个按键，请使用字母、数字或 F1–F12。',
        });
        return;
      }

      const candidate = shortcutFromKeyboardEvent(event);
      if (!candidate) {
        setFeedback({
          tone: 'error',
          message: '快捷键至少需要包含 Ctrl、Alt 或 Cmd 中的一个。',
        });
        return;
      }
      if (isReservedShortcut(candidate)) {
        setFeedback({
          tone: 'error',
          message: '这个组合被浏览器或系统保留，按下后不会到达网页，请换一个。',
        });
        return;
      }
      if (isCommonEditingShortcut(candidate)) {
        setFeedback({
          tone: 'error',
          message: '这个组合常用于复制、粘贴或撤销，会覆盖网页的基础操作，请换一个。',
        });
        return;
      }

      setDraft(candidate);
      setRecording(false);
      setRecordingPreview('');
      setFeedback({ tone: 'info', message: '已录制新的快捷键，点击「保存」后生效。' });
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [recording, isMac]);

  const isDirty = !shortcutEquals(draft, saved);
  const canSave = loaded && isDirty && !recording && !saving;

  const startRecording = (): void => {
    setRecording(true);
    setRecordingPreview('');
    setFeedback(null);
  };

  const cancelRecording = (): void => {
    setRecording(false);
    setRecordingPreview('');
  };

  const cancelDraft = (): void => {
    setDraft(saved);
    setRecording(false);
    setRecordingPreview('');
    setFeedback(null);
  };

  const handleSave = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    const ok = await saveShortcutConfig(draft);
    setSaving(false);
    if (ok) {
      setSaved({ ...draft });
      setFeedback({
        tone: 'success',
        message: '已保存。当前打开的网页会立即生效，刷新后仍然保留。',
      });
    } else {
      setFeedback({ tone: 'error', message: '保存失败，请重试。' });
    }
  };

  const handleReset = async (): Promise<void> => {
    if (saving) return;
    setRecording(false);
    setRecordingPreview('');
    setSaving(true);
    const ok = await saveShortcutConfig(DEFAULT_SHORTCUT);
    setSaving(false);
    if (ok) {
      const config = { ...DEFAULT_SHORTCUT };
      setSaved(config);
      setDraft(config);
      setFeedback({ tone: 'success', message: '已恢复默认快捷键。' });
    } else {
      setFeedback({ tone: 'error', message: '恢复默认失败，请重试。' });
    }
  };

  return (
    <main className="mx-auto min-h-screen w-full max-w-2xl px-6 py-10 font-sans text-neutral-200">
      <header className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-sky-500 shadow-[0_0_6px_rgba(59,130,246,0.8)]" />
        <h1 className="text-lg font-semibold tracking-tight text-neutral-100">快捷键设置</h1>
      </header>
      <p className="mt-2 text-sm leading-relaxed text-neutral-400">
        设置进入元素选择模式的快捷键。默认是 Alt + Shift + X，修改后对所有普通网页生效。
      </p>

      <section className="mt-6 rounded-xl border border-white/[0.08] bg-[#1b1d23] p-5">
        <h2 className="text-sm font-medium text-neutral-200">当前快捷键</h2>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {getShortcutParts(saved, isMac).map((part, index) => (
            <Fragment key={`${part}-${index}`}>
              {index > 0 && <span className="text-neutral-600">+</span>}
              <kbd className="rounded-md border border-white/10 bg-neutral-800 px-2.5 py-1 font-sans text-sm text-neutral-100 shadow-sm">
                {part}
              </kbd>
            </Fragment>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={startRecording}
            disabled={!loaded || recording || saving}
            className="h-9 rounded-md bg-sky-600 px-4 text-sm font-medium text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {recording ? '正在录制…' : '修改快捷键'}
          </button>
          <button
            type="button"
            onClick={() => void handleReset()}
            disabled={
              !loaded || recording || saving || shortcutEquals(saved, DEFAULT_SHORTCUT)
            }
            className="h-9 rounded-md border border-neutral-700/70 bg-neutral-800/60 px-4 text-sm text-neutral-300 transition-colors hover:bg-neutral-700/60 hover:text-neutral-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            恢复默认
          </button>
        </div>

        {recording && (
          <div
            className="mt-4 rounded-lg border border-sky-500/40 bg-sky-950/30 p-4"
            aria-live="polite"
          >
            <p className="text-sm text-sky-200">
              请按下新的快捷键…
              {recordingPreview && (
                <span className="ml-2 font-medium text-white">{recordingPreview}</span>
              )}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-sky-200/60">
              按 Esc 取消。快捷键至少需要包含 Ctrl、Alt 或 Cmd 中的一个，支持字母、数字和 F1–F12。
              请避免按 Ctrl/Cmd + W、T、N 等浏览器保留组合，它们会被浏览器直接执行。
            </p>
            <button
              type="button"
              onClick={cancelRecording}
              className="mt-3 rounded-md border border-sky-500/40 px-3 py-1 text-xs text-sky-200 transition-colors hover:bg-sky-500/10"
            >
              取消录制
            </button>
          </div>
        )}

        {!recording && isDirty && (
          <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-950/20 p-4">
            <p className="text-sm text-amber-200">
              待保存：{formatShortcut(draft, isMac)}
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={!canSave}
                className="h-8 rounded-md bg-sky-600 px-3 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                保存
              </button>
              <button
                type="button"
                onClick={cancelDraft}
                disabled={saving}
                className="h-8 rounded-md border border-neutral-700/70 bg-neutral-800/60 px-3 text-xs text-neutral-300 transition-colors hover:bg-neutral-700/60 hover:text-neutral-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                取消
              </button>
            </div>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className={[
              'mt-4 rounded-md border px-3 py-2 text-sm leading-relaxed',
              feedbackClasses[feedback.tone],
            ].join(' ')}
          >
            {feedback.message}
          </div>
        )}
      </section>

      <section className="mt-6 space-y-5 text-sm leading-relaxed text-neutral-400">
        <div>
          <h2 className="text-sm font-medium text-neutral-200">生效方式</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>编辑器关闭时，按下快捷键会直接打开编辑器并进入选择模式。</li>
            <li>编辑器显示时，在编辑模式和选择模式之间切换。</li>
            <li>输入框聚焦时也可以使用；输入法组合期间不会触发。</li>
          </ul>
        </div>

        <div>
          <h2 className="text-sm font-medium text-neutral-200">限制</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>仅在普通网页获得焦点时生效；浏览器内部页面、扩展商店和 PDF 页面无法使用。</li>
            <li>网页内嵌框架（iframe）获得焦点时不会触发。</li>
            <li>
              浏览器保留的快捷键（如 Ctrl + W、Ctrl + T）会被浏览器优先处理，无法设为插件快捷键。
            </li>
            <li>快捷键会覆盖网页自身的同名快捷键；请避免使用复制、粘贴、撤销等常用编辑组合。</li>
            <li>
              Windows 上 Alt + Shift 是输入法/键盘布局切换组合，Ctrl + Alt
              在部分布局中等同 AltGr，如冲突请换一个组合。
            </li>
          </ul>
        </div>

        <p className="text-xs text-neutral-600">
          快捷键只保存在本地浏览器（chrome.storage.local），不会上传。
        </p>
      </section>
    </main>
  );
}

function formatModifierPreview(event: KeyboardEvent, isMac: boolean): string {
  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push(isMac ? 'Option' : 'Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push(isMac ? 'Cmd' : 'Meta');
  parts.push('…');
  return parts.join(' + ');
}
