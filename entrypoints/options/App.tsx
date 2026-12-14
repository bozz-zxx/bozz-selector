import { Fragment, useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { BrandLogoBadge } from '../../core/brand-logo';
import { PRODUCT_NAME } from '../../core/constants';
import { DEFAULT_COPY_MODE } from '../../core/copy-mode';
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
import { loadCopyMode, loadShortcutConfig, saveCopyMode, saveShortcutConfig } from '../../core/storage';
import type { CopyMode, ShortcutConfig } from '../../core/types';

type FeedbackTone = 'success' | 'error' | 'info';

const COPY_MODE_OPTIONS: Array<{
  value: CopyMode;
  title: string;
  hint?: string;
  description: string;
}> = [
  {
    value: 'normal',
    title: '普通模式',
    hint: '默认',
    description:
      '页面路径 + HTML 元素（保持默认层级截断）+ 紧凑 CSS，适合精确排查和修改样式。',
  },
  {
    value: 'compact',
    title: '简洁模式',
    description:
      '页面路径 + 压缩 HTML（去除 CSS、仅保留一层子元素并去掉换行），更省 Token。',
  },
];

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
  const [saved, setSaved] = useState<ShortcutConfig>(DEFAULT_SHORTCUT);
  const [loaded, setLoaded] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingPreview, setRecordingPreview] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [saving, setSaving] = useState(false);
  const [copyMode, setCopyMode] = useState<CopyMode>(DEFAULT_COPY_MODE);
  const [modeSaving, setModeSaving] = useState(false);
  const [modeFeedback, setModeFeedback] = useState<Feedback | null>(null);

  // 读取已保存的快捷键与复制模式；缺失或非法时回退默认值
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [storedShortcut, storedCopyMode] = await Promise.all([
        loadShortcutConfig(),
        loadCopyMode(),
      ]);
      if (cancelled) return;
      const config = storedShortcut ?? { ...DEFAULT_SHORTCUT };
      setSaved(config);
      setCopyMode(storedCopyMode);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const changeCopyMode = useCallback(async (next: CopyMode): Promise<void> => {
    if (next === copyMode || modeSaving) return;
    setModeSaving(true);
    const ok = await saveCopyMode(next);
    setModeSaving(false);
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

  const commitShortcut = useCallback(
    async (candidate: ShortcutConfig, successMessage?: string): Promise<void> => {
      setSaving(true);
      const ok = await saveShortcutConfig(candidate);
      setSaving(false);
      if (ok) {
        const next = { ...candidate };
        setSaved(next);
        setFeedback({
          tone: 'success',
          message:
            successMessage ??
            `已保存为 ${formatShortcut(next, isMac)}，所有已打开网页立即生效。`,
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

      setRecording(false);
      setRecordingPreview('');
      void commitShortcut(candidate);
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
  }, [recording, isMac, commitShortcut]);

  const startRecording = (event: React.MouseEvent<HTMLButtonElement>): void => {
    event.currentTarget.blur();
    setRecording(true);
    setRecordingPreview('');
    setFeedback(null);
  };

  const cancelRecording = (): void => {
    setRecording(false);
    setRecordingPreview('');
    setFeedback(null);
  };

  const handleReset = async (): Promise<void> => {
    if (saving) return;
    setRecording(false);
    setRecordingPreview('');
    await commitShortcut(
      DEFAULT_SHORTCUT,
      `已恢复默认快捷键（${formatShortcut(DEFAULT_SHORTCUT, isMac)}），所有网页立即生效。`,
    );
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col px-6 py-10 font-sans text-[#0f1419]">
      {/* 顶部标题栏：白底主色风格 */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <BrandLogoBadge size={32} />
          <div>
            <h1 className="text-[16px] font-semibold leading-tight tracking-tight text-[#0f1419]">
              {PRODUCT_NAME}
            </h1>
            <p className="mt-0.5 text-[12px] text-[#536471]">设置</p>
          </div>
        </div>
        <span className="rounded-full border border-[#eff3f4] bg-white px-2.5 py-1 font-mono text-[11px] text-[#536471]">
          {version}
        </span>
      </header>

      {/* 复制模式设置卡片 */}
      <section className="mt-6 overflow-hidden rounded-2xl border border-[#eff3f4] bg-white shadow-[0_1px_4px_rgba(15,20,25,0.04)]">
        <div className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-[#0f1419]">复制模式</h2>
            <span className="text-[11.5px] text-[#536471]">选择即保存</span>
          </div>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#536471]">
            选择复制提示词时的内容格式，保存后编辑器复制按钮、Enter 键复制与 Popup 复制统一生效。
          </p>

          <div
            role="radiogroup"
            aria-label="复制模式"
            className="mt-4 grid gap-2.5 sm:grid-cols-2"
          >
            {COPY_MODE_OPTIONS.map((option) => {
              const selected = copyMode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!loaded || modeSaving}
                  onClick={() => void changeCopyMode(option.value)}
                  className={[
                    'flex cursor-pointer flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                    selected
                      ? 'border-[#0f1419] bg-white shadow-[0_0_0_1px_#0f1419]'
                      : 'border-[#eff3f4] bg-[#f7f9f9] hover:border-[#cfd9de] hover:bg-white',
                  ].join(' ')}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[#0f1419]">
                      {option.title}
                      {option.hint && (
                        <span className="ml-1.5 text-[11px] font-normal text-[#536471]">
                          （{option.hint}）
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
      </section>

      {/* 主设置卡片 */}
      <section className="mt-4 overflow-hidden rounded-2xl border border-[#eff3f4] bg-white shadow-[0_1px_4px_rgba(15,20,25,0.04)]">
        <div className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-[#0f1419]">元素选择快捷键</h2>
            <span className="text-[11.5px] text-[#536471]">
              默认 {formatShortcut(DEFAULT_SHORTCUT, isMac)}
            </span>
          </div>

          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#536471]">
            在任意网页按下快捷键即可直接开始选择元素，选中后再于元素下方展开提示词输入框。
          </p>

          {/* 快捷键显示 / 原地录制框 */}
          <div
            className={[
              'mt-4 flex min-h-[58px] items-center justify-between rounded-xl border px-4 py-3 transition-colors',
              recording
                ? 'border-[#0f1419] bg-white'
                : 'border-[#eff3f4] bg-[#f7f9f9]',
            ].join(' ')}
            aria-live="polite"
          >
            {recording ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#0f1419]" />
                <span className="text-[13px] font-medium text-[#0f1419]">
                  {recordingPreview || '请直接按下新的快捷键组合…'}
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {getShortcutParts(saved, isMac).map((part, index) => (
                  <Fragment key={`${part}-${index}`}>
                    {index > 0 && <span className="text-xs text-[#536471]">+</span>}
                    <kbd className="rounded-lg border border-[#cfd9de] bg-white px-2.5 py-1 font-mono text-[13px] font-medium text-[#0f1419] shadow-[0_1px_0_#cfd9de]">
                      {part}
                    </kbd>
                  </Fragment>
                ))}
              </div>
            )}

            <span className="ml-3 shrink-0 text-[11px] text-[#536471]">
              {recording ? 'Esc 取消' : '按下即保存'}
            </span>
          </div>

          {/* 按钮组：黑主按钮 + 白描边次按钮 */}
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            {recording ? (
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
                onClick={startRecording}
                disabled={!loaded || saving}
                className="h-9 cursor-pointer rounded-full bg-[#0f1419] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#272c30] active:bg-[#3e4144] disabled:cursor-not-allowed disabled:opacity-50"
              >
                修改快捷键
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleReset()}
              disabled={
                !loaded || recording || saving || shortcutEquals(saved, DEFAULT_SHORTCUT)
              }
              className="h-9 cursor-pointer rounded-full border border-[#cfd9de] bg-white px-5 text-[13px] font-medium text-[#0f1419] transition-colors hover:border-[#b8c4ca] hover:bg-[#0f1419]/[0.05] disabled:cursor-not-allowed disabled:opacity-40"
            >
              恢复默认
            </button>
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

      {/* 使用说明分组卡片 */}
      <section className="mt-4 overflow-hidden rounded-2xl border border-[#eff3f4] bg-white text-[12.5px] leading-relaxed text-[#536471] shadow-[0_1px_4px_rgba(15,20,25,0.04)]">
        <div className="p-5">
          <h2 className="text-[13px] font-semibold text-[#0f1419]">使用方式</h2>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>按下快捷键直接进入选择模式（不弹出空输入框），点击页面元素后再在元素下方展开输入框。</li>
            <li>进入选择模式后可直接连续点击多个元素，不会自动退出；点击退出按钮或按 Esc 退出选择。</li>
            <li>在输入框按 Enter 直接复制并关闭（Shift + Enter 换行）；普通编辑态按 Esc 关闭输入框。</li>
          </ul>
        </div>

        <div className="border-t border-[#eff3f4] p-5">
          <h2 className="text-[13px] font-semibold text-[#0f1419]">限制与建议</h2>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>快捷键至少需包含 Ctrl、Alt 或 Cmd 之一，支持字母、数字与 F1–F12。</li>
            <li>浏览器内部页面、扩展商店、PDF 页面及内嵌 iframe 中无法触发。</li>
            <li>浏览器保留组合（如 Ctrl + W / T / N）与常用编辑组合（Ctrl + C / V / Z 等）无法设为插件快捷键。</li>
            <li>Windows 上 Alt + Shift 可能与输入法切换冲突，建议改用 Alt + Q / Alt + 1 等组合。</li>
          </ul>
        </div>

        <footer className="border-t border-[#eff3f4] bg-[#f7f9f9] px-5 py-2.5 text-[11.5px] text-[#536471]">
          快捷键与复制模式仅保存在本地浏览器（chrome.storage.local），不会上传任何数据。
        </footer>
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
  if (parts.length === 0) return '';
  parts.push('…');
  return parts.join(' + ');
}
