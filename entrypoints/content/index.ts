import { defineContentScript } from 'wxt/utils/define-content-script';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { browser } from 'wxt/browser';
import { normalizeAreaSelectScope } from '../../core/area-select-scope';
import { normalizeCopyMode } from '../../core/copy-mode';
import {
  DEFAULT_AREA_SHORTCUT,
  DEFAULT_CLEAR_SHORTCUT,
  DEFAULT_SCREENSHOT_SHORTCUT,
  DEFAULT_SHORTCUT,
  normalizeShortcut,
} from '../../core/shortcut';
import {
  loadAreaSelectScope,
  loadAreaShortcutConfig,
  loadClearShortcutConfig,
  loadCopyMode,
  loadScreenshotShortcutConfig,
  loadShortcutConfig,
  STORAGE_KEYS,
} from '../../core/storage';
import type { CommandMessage, CommandResponse } from '../../core/types';
import { AppController } from './app-controller';
import { mountEditor } from './editor/mount';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  // 样式全部注入 Shadow DOM，绝不污染原网页
  cssInjectionMode: 'ui',

  async main(ctx) {
    // 先读取快捷键、复制模式与范围选择策略再创建控制器，避免页面加载初期仍使用旧默认值
    const [
      shortcutConfig,
      areaShortcutConfig,
      clearShortcutConfig,
      screenshotShortcutConfig,
      copyMode,
      areaSelectScope,
    ] = await Promise.all([
      loadShortcutConfig(),
      loadAreaShortcutConfig(),
      loadClearShortcutConfig(),
      loadScreenshotShortcutConfig(),
      loadCopyMode(),
      loadAreaSelectScope(),
    ]);
    const controller = new AppController({
      shortcut: shortcutConfig ?? DEFAULT_SHORTCUT,
      areaShortcut: areaShortcutConfig ?? DEFAULT_AREA_SHORTCUT,
      clearShortcut: clearShortcutConfig ?? DEFAULT_CLEAR_SHORTCUT,
      screenshotShortcut: screenshotShortcutConfig ?? DEFAULT_SCREENSHOT_SHORTCUT,
      copyMode,
      areaSelectScope,
    });

    // 设置页保存后，已打开的页面通过 storage 变化立即换用新配置
    const handleStorageChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ): void => {
      if (areaName !== 'local') return;
      const shortcutChange = changes[STORAGE_KEYS.shortcut];
      if (shortcutChange) {
        controller.setShortcut(normalizeShortcut(shortcutChange.newValue, DEFAULT_SHORTCUT));
      }
      const areaShortcutChange = changes[STORAGE_KEYS.areaShortcut];
      if (areaShortcutChange) {
        controller.setAreaShortcut(
          normalizeShortcut(areaShortcutChange.newValue, DEFAULT_AREA_SHORTCUT),
        );
      }
      const clearShortcutChange = changes[STORAGE_KEYS.clearShortcut];
      if (clearShortcutChange) {
        controller.setClearShortcut(
          normalizeShortcut(clearShortcutChange.newValue, DEFAULT_CLEAR_SHORTCUT),
        );
      }
      const screenshotShortcutChange = changes[STORAGE_KEYS.screenshotShortcut];
      if (screenshotShortcutChange) {
        controller.setScreenshotShortcut(
          normalizeShortcut(screenshotShortcutChange.newValue, DEFAULT_SCREENSHOT_SHORTCUT),
        );
      }
      const copyModeChange = changes[STORAGE_KEYS.copyMode];
      if (copyModeChange) {
        controller.setCopyMode(normalizeCopyMode(copyModeChange.newValue));
      }
      const areaScopeChange = changes[STORAGE_KEYS.areaSelectScope];
      if (areaScopeChange) {
        controller.setAreaSelectScope(normalizeAreaSelectScope(areaScopeChange.newValue));
      }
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
        sendResponse(controller.handleCommand(message.command));
        return true;
      },
    );

    // 页面卸载（关闭/刷新/切走）前退出选择模式，避免残留的全局事件监听
    ctx.addEventListener(window, 'pagehide', () => {
      controller.stopPicking();
      controller.stopAreaSelecting();
    });
  },
});

function isCommandMessage(message: unknown): message is CommandMessage {
  if (!message || typeof message !== 'object') return false;
  const candidate = message as Partial<CommandMessage>;
  return candidate.type === 'vpb:command' && typeof candidate.command === 'string';
}
