import { defineContentScript } from 'wxt/utils/define-content-script';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { browser } from 'wxt/browser';
import { DEFAULT_SHORTCUT, normalizeShortcut } from '../../core/shortcut';
import { loadShortcutConfig, STORAGE_KEYS } from '../../core/storage';
import type { CommandMessage, CommandResponse, ExtensionCommand } from '../../core/types';
import { AppController } from './app-controller';
import { mountEditor } from './editor/mount';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  // 样式全部注入 Shadow DOM，绝不污染原网页
  cssInjectionMode: 'ui',

  async main(ctx) {
    // 先读取快捷键配置再创建控制器，避免页面加载初期仍使用旧默认值
    const shortcut = (await loadShortcutConfig()) ?? DEFAULT_SHORTCUT;
    const controller = new AppController({ shortcut });

    // 设置页保存后，已打开的页面通过 storage 变化立即换用新快捷键
    const handleStorageChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ): void => {
      if (areaName !== 'local') return;
      const change = changes[STORAGE_KEYS.shortcut];
      if (!change) return;
      controller.setShortcut(normalizeShortcut(change.newValue));
    };
    browser.storage.onChanged.addListener(handleStorageChange);
    ctx.onInvalidated(() => {
      browser.storage.onChanged.removeListener(handleStorageChange);
    });

    const ui = await createShadowRootUi(ctx, {
      name: 'visual-prompt-builder-root',
      position: 'inline',
      anchor: 'body',
      append: 'last',
      isolateEvents: true,
      onMount: (container, _shadow, shadowHost) => {
        controller.attachPluginHost(shadowHost);
        return mountEditor(container, controller);
      },
      onRemove: (mounted) => {
        mounted?.unmount();
        controller.destroy();
      },
    });

    ui.mount();

    browser.runtime.onMessage.addListener(
      (message: unknown, _sender, sendResponse: (response: CommandResponse) => void) => {
        if (!isCommandMessage(message)) return;
        applyCommand(controller, message.command);
        sendResponse({ ok: true, mode: controller.mode });
        return true;
      },
    );

    // 页面卸载（关闭/刷新/切走）前退出选择模式，避免残留的全局事件监听
    ctx.addEventListener(window, 'pagehide', () => {
      controller.stopPicking();
    });
  },
});

function isCommandMessage(message: unknown): message is CommandMessage {
  if (!message || typeof message !== 'object') return false;
  const candidate = message as Partial<CommandMessage>;
  return candidate.type === 'vpb:command' && typeof candidate.command === 'string';
}

function applyCommand(controller: AppController, command: ExtensionCommand): void {
  switch (command) {
    case 'open':
      controller.open();
      break;
    case 'close':
      controller.close();
      break;
    case 'toggle':
      controller.toggle();
      break;
    case 'toggle-picking':
      controller.togglePicking();
      break;
    case 'start-picking':
      controller.startPicking();
      break;
    case 'stop-picking':
      controller.stopPicking();
      break;
    case 'clear':
      controller.clear();
      break;
    default:
      break;
  }
}
