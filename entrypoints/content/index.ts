import { defineContentScript } from 'wxt/utils/define-content-script';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { browser } from 'wxt/browser';
import type { CommandMessage, CommandResponse, ExtensionCommand } from '../../core/types';
import { AppController } from './app-controller';
import { mountEditor } from './editor/mount';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  // 样式全部注入 Shadow DOM，绝不污染原网页
  cssInjectionMode: 'ui',

  async main(ctx) {
    const controller = new AppController();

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
