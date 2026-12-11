import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { PRODUCT_NAME } from '../../core/constants';
import { DEFAULT_SHORTCUT, formatShortcut, isMacPlatform } from '../../core/shortcut';
import { loadShortcutConfig } from '../../core/storage';
import type { AppMode, CommandResponse, ExtensionCommand } from '../../core/types';

const modeLabels: Record<AppMode, string> = {
  hidden: '已关闭',
  editing: '编辑中',
  selecting: '选择元素中',
};

const commandLabels: Record<ExtensionCommand, string> = {
  open: '已打开编辑器',
  close: '已关闭编辑器',
  toggle: '已切换编辑器',
  'toggle-picking': '已切换选择模式',
  'start-picking': '已进入选择模式',
  'stop-picking': '已退出选择模式',
  clear: '已清空提示词',
};

async function sendCommand(command: ExtensionCommand): Promise<CommandResponse> {
  try {
    const response = (await browser.runtime.sendMessage({
      type: 'vpb:command',
      command,
    })) as CommandResponse | undefined;
    return response ?? { ok: false, error: '插件后台无响应，请重新加载扩展。' };
  } catch {
    return { ok: false, error: '无法与插件后台通信，请重新加载扩展。' };
  }
}

export function App() {
  const [mode, setMode] = useState<AppMode | null>(null);
  const [message, setMessage] = useState('正在连接当前页面…');
  const [tone, setTone] = useState<'idle' | 'success' | 'error'>('idle');
  const [busy, setBusy] = useState(false);
  const [shortcutLabel, setShortcutLabel] = useState(() =>
    formatShortcut(DEFAULT_SHORTCUT, isMacPlatform()),
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const response = await sendCommand('open');
      if (cancelled) return;
      if (response.ok) {
        setMode(response.mode ?? 'editing');
        setMessage('编辑器已就绪');
        setTone('success');
      } else {
        setMessage(response.error ?? '无法在当前页面打开编辑器');
        setTone('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 展示当前生效的快捷键（默认 Alt + Shift + X）
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await loadShortcutConfig();
      if (cancelled) return;
      setShortcutLabel(formatShortcut(stored ?? DEFAULT_SHORTCUT, isMacPlatform()));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openShortcutSettings = async () => {
    try {
      await browser.runtime.openOptionsPage();
    } catch {
      setMessage('无法打开快捷键设置页面，请从扩展详情页进入。');
      setTone('error');
    }
  };

  const run = async (command: ExtensionCommand) => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await sendCommand(command);
      if (response.ok) {
        if (response.mode) setMode(response.mode);
        setMessage(commandLabels[command]);
        setTone('success');
      } else {
        setMessage(response.error ?? '操作失败，请重试');
        setTone('error');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="w-[320px] bg-[#16171d] p-3 font-sans text-neutral-200">
      <header className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-sky-500 shadow-[0_0_6px_rgba(59,130,246,0.8)]" />
        <h1 className="text-[13px] font-semibold tracking-tight text-neutral-100">{PRODUCT_NAME}</h1>
        {mode && (
          <span className="ml-auto rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] text-neutral-400">
            {modeLabels[mode]}
          </span>
        )}
      </header>

      <p className="mt-1.5 text-[11px] leading-relaxed text-neutral-500">
        在页面底部打开悬浮编辑器，选择网页元素并组合成提示词。
      </p>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <ActionButton
          label="打开编辑器"
          variant="primary"
          disabled={busy}
          onClick={() => void run('open')}
        />
        <ActionButton
          label="选择页面元素"
          variant="secondary"
          disabled={busy}
          onClick={() => void run('start-picking')}
        />
        <ActionButton
          label="关闭编辑器"
          variant="secondary"
          disabled={busy}
          onClick={() => void run('close')}
        />
        <ActionButton
          label="清空提示词"
          variant="danger"
          disabled={busy}
          onClick={() => void run('clear')}
        />
      </div>

      <div
        className={[
          'mt-3 rounded-md border px-2 py-1.5 text-[11px] leading-relaxed',
          tone === 'error'
            ? 'border-red-500/40 bg-red-950/40 text-red-300'
            : tone === 'success'
              ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-300'
              : 'border-neutral-800 bg-neutral-900/60 text-neutral-400',
        ].join(' ')}
      >
        {message}
      </div>

      <footer className="mt-2.5 flex items-center justify-between gap-2 text-[10.5px] text-neutral-600">
        <span className="truncate">快捷键 {shortcutLabel}：选择页面元素</span>
        <button
          type="button"
          onClick={() => void openShortcutSettings()}
          className="shrink-0 text-sky-500 transition-colors hover:text-sky-400"
        >
          快捷键设置
        </button>
      </footer>
    </main>
  );
}

interface ActionButtonProps {
  label: string;
  variant: 'primary' | 'secondary' | 'danger';
  disabled: boolean;
  onClick: () => void;
}

const variantClasses: Record<ActionButtonProps['variant'], string> = {
  primary: 'bg-sky-600 text-white hover:bg-sky-500 active:bg-sky-700',
  secondary:
    'border border-neutral-700/70 bg-neutral-800/60 text-neutral-300 hover:bg-neutral-700/60 hover:text-neutral-100',
  danger:
    'border border-red-500/25 bg-red-500/10 text-red-300 hover:bg-red-500/20 hover:text-red-200',
};

function ActionButton({ label, variant, disabled, onClick }: ActionButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={[
        'h-8 rounded-md text-[11.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        variantClasses[variant],
      ].join(' ')}
    >
      {label}
    </button>
  );
}
