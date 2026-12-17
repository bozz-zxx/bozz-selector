import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: vi.fn(),
        set: vi.fn(),
        remove: vi.fn(),
      },
    },
  },
}));

import { browser } from 'wxt/browser';
import {
  DEFAULT_AREA_SELECT_SCOPE,
  isAreaSelectScope,
  normalizeAreaSelectScope,
} from '../core/area-select-scope';
import { DEFAULT_COPY_MODE, isCopyMode, normalizeCopyMode } from '../core/copy-mode';
import {
  DEFAULT_AREA_SHORTCUT,
  DEFAULT_PANEL_SHORTCUT,
  DEFAULT_SHORTCUT,
} from '../core/shortcut';
import {
  getContentStorageKey,
  getPageKey,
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
  STORAGE_KEYS,
} from '../core/storage';

const storageLocal = browser.storage.local as unknown as {
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('getPageKey', () => {
  it('保留 origin 与 pathname，忽略 query 和 hash', () => {
    expect(getPageKey('https://example.com/products/list?page=2#top')).toBe(
      'https://example.com/products/list',
    );
  });

  it('不同网站生成不同的键', () => {
    const a = getPageKey('https://a.example.com/login');
    const b = getPageKey('https://b.example.com/login');
    expect(a).not.toBe(b);
  });

  it('根路径正常处理', () => {
    expect(getPageKey('http://localhost:3000/')).toBe('http://localhost:3000/');
  });

  it('非法 URL 回退为原始字符串', () => {
    expect(getPageKey('not-a-url')).toBe('not-a-url');
  });
});

describe('getContentStorageKey', () => {
  it('使用固定前缀拼接页面键', () => {
    expect(getContentStorageKey('https://example.com/')).toBe(
      `${STORAGE_KEYS.contentPrefix}https://example.com/`,
    );
  });
});

describe('loadShortcutConfig', () => {
  it('读取合法配置', async () => {
    storageLocal.get.mockResolvedValue({ [STORAGE_KEYS.shortcut]: DEFAULT_SHORTCUT });

    await expect(loadShortcutConfig()).resolves.toEqual(DEFAULT_SHORTCUT);
    expect(storageLocal.get).toHaveBeenCalledWith(STORAGE_KEYS.shortcut);
  });

  it('缺失时返回 null', async () => {
    storageLocal.get.mockResolvedValue({});
    await expect(loadShortcutConfig()).resolves.toBeNull();
  });

  it('非法配置返回 null', async () => {
    storageLocal.get.mockResolvedValue({
      [STORAGE_KEYS.shortcut]: {
        code: 'Escape',
        ctrl: true,
        alt: false,
        shift: false,
        meta: false,
      },
    });
    await expect(loadShortcutConfig()).resolves.toBeNull();
  });

  it('读取异常返回 null', async () => {
    storageLocal.get.mockRejectedValue(new Error('boom'));
    await expect(loadShortcutConfig()).resolves.toBeNull();
  });
});

describe('saveShortcutConfig', () => {
  it('写入合法配置并返回 true', async () => {
    storageLocal.set.mockResolvedValue(undefined);

    await expect(saveShortcutConfig(DEFAULT_SHORTCUT)).resolves.toBe(true);
    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.shortcut]: DEFAULT_SHORTCUT,
    });
  });

  it('非法配置不写入并返回 false', async () => {
    const invalid = { ...DEFAULT_SHORTCUT, code: 'Escape' };

    await expect(saveShortcutConfig(invalid)).resolves.toBe(false);
    expect(storageLocal.set).not.toHaveBeenCalled();
  });

  it('写入异常返回 false', async () => {
    storageLocal.set.mockRejectedValue(new Error('boom'));
    await expect(saveShortcutConfig(DEFAULT_SHORTCUT)).resolves.toBe(false);
  });
});

describe('范围选择与清空截图快捷键存储', () => {
  const clearShortcut = {
    code: 'KeyC',
    ctrl: false,
    alt: true,
    shift: true,
    meta: false,
  };
  const screenshotShortcut = {
    code: 'KeyS',
    ctrl: false,
    alt: true,
    shift: true,
    meta: false,
  };

  it('范围选择使用独立存储键读取合法配置', async () => {
    storageLocal.get.mockResolvedValue({
      [STORAGE_KEYS.areaShortcut]: DEFAULT_AREA_SHORTCUT,
    });

    await expect(loadAreaShortcutConfig()).resolves.toEqual(DEFAULT_AREA_SHORTCUT);
    expect(storageLocal.get).toHaveBeenCalledWith(STORAGE_KEYS.areaShortcut);
  });

  it('清空与截图使用独立存储键读取合法配置', async () => {
    storageLocal.get
      .mockResolvedValueOnce({ [STORAGE_KEYS.clearShortcut]: clearShortcut })
      .mockResolvedValueOnce({ [STORAGE_KEYS.screenshotShortcut]: screenshotShortcut });

    await expect(loadClearShortcutConfig()).resolves.toEqual(clearShortcut);
    await expect(loadScreenshotShortcutConfig()).resolves.toEqual(screenshotShortcut);
    expect(storageLocal.get).toHaveBeenNthCalledWith(1, STORAGE_KEYS.clearShortcut);
    expect(storageLocal.get).toHaveBeenNthCalledWith(2, STORAGE_KEYS.screenshotShortcut);
  });

  it('呼出/收起输入框面板使用独立存储键读写合法配置', async () => {
    storageLocal.get.mockResolvedValue({
      [STORAGE_KEYS.panelShortcut]: DEFAULT_PANEL_SHORTCUT,
    });

    await expect(loadPanelShortcutConfig()).resolves.toEqual(DEFAULT_PANEL_SHORTCUT);
    expect(storageLocal.get).toHaveBeenCalledWith(STORAGE_KEYS.panelShortcut);

    storageLocal.set.mockResolvedValue(undefined);
    await expect(savePanelShortcutConfig(DEFAULT_PANEL_SHORTCUT)).resolves.toBe(true);
    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.panelShortcut]: DEFAULT_PANEL_SHORTCUT,
    });
  });

  it('缺失或非法时返回 null', async () => {
    storageLocal.get.mockResolvedValue({});
    await expect(loadAreaShortcutConfig()).resolves.toBeNull();
    await expect(loadClearShortcutConfig()).resolves.toBeNull();
    await expect(loadScreenshotShortcutConfig()).resolves.toBeNull();
    await expect(loadPanelShortcutConfig()).resolves.toBeNull();

    storageLocal.get.mockResolvedValue({
      [STORAGE_KEYS.areaShortcut]: { ...DEFAULT_AREA_SHORTCUT, code: 'Escape' },
    });
    await expect(loadAreaShortcutConfig()).resolves.toBeNull();

    storageLocal.get.mockResolvedValue({
      [STORAGE_KEYS.panelShortcut]: { ...DEFAULT_PANEL_SHORTCUT, code: 'Escape' },
    });
    await expect(loadPanelShortcutConfig()).resolves.toBeNull();
  });

  it('写入独立存储键并返回 true', async () => {
    storageLocal.set.mockResolvedValue(undefined);

    await expect(saveAreaShortcutConfig(DEFAULT_AREA_SHORTCUT)).resolves.toBe(true);
    expect(storageLocal.set).toHaveBeenLastCalledWith({
      [STORAGE_KEYS.areaShortcut]: DEFAULT_AREA_SHORTCUT,
    });
    await expect(saveClearShortcutConfig(clearShortcut)).resolves.toBe(true);
    expect(storageLocal.set).toHaveBeenLastCalledWith({
      [STORAGE_KEYS.clearShortcut]: clearShortcut,
    });
    await expect(saveScreenshotShortcutConfig(screenshotShortcut)).resolves.toBe(true);
    expect(storageLocal.set).toHaveBeenLastCalledWith({
      [STORAGE_KEYS.screenshotShortcut]: screenshotShortcut,
    });
  });

  it('非法配置不写入并返回 false', async () => {
    storageLocal.set.mockResolvedValue(undefined);
    await expect(saveClearShortcutConfig({ ...clearShortcut, code: 'Escape' })).resolves.toBe(
      false,
    );
    await expect(
      saveScreenshotShortcutConfig({ ...screenshotShortcut, alt: false, ctrl: false, shift: false }),
    ).resolves.toBe(false);
    await expect(
      saveAreaShortcutConfig({ ...DEFAULT_AREA_SHORTCUT, code: 'Escape' }),
    ).resolves.toBe(false);
    await expect(
      savePanelShortcutConfig({ ...DEFAULT_PANEL_SHORTCUT, code: 'Escape' }),
    ).resolves.toBe(false);
    expect(storageLocal.set).not.toHaveBeenCalled();
  });
});

describe('copy-mode 默认值与规范化', () => {
  it('默认复制模式为简洁模式（内置值 compact）', () => {
    expect(DEFAULT_COPY_MODE).toBe('compact');
    expect(isCopyMode('normal')).toBe(true);
    expect(isCopyMode('compact')).toBe(true);
  });

  it('缺失、非法值都回退简洁模式，历史值 normal 保持不变', () => {
    expect(normalizeCopyMode(undefined)).toBe('compact');
    expect(normalizeCopyMode('')).toBe('compact');
    expect(normalizeCopyMode('compact-plus')).toBe('compact');
    expect(normalizeCopyMode('normal')).toBe('normal');
    expect(normalizeCopyMode('compact')).toBe('compact');
  });
});

describe('loadCopyMode', () => {
  it('读取已保存的简洁模式', async () => {
    storageLocal.get.mockResolvedValue({ [STORAGE_KEYS.copyMode]: 'compact' });

    await expect(loadCopyMode()).resolves.toBe('compact');
    expect(storageLocal.get).toHaveBeenCalledWith(STORAGE_KEYS.copyMode);
  });

  it('读取已保存的详细模式（内部值仍为 normal）', async () => {
    storageLocal.get.mockResolvedValue({ [STORAGE_KEYS.copyMode]: 'normal' });
    await expect(loadCopyMode()).resolves.toBe('normal');
  });

  it('缺失时回退默认简洁模式', async () => {
    storageLocal.get.mockResolvedValue({});
    await expect(loadCopyMode()).resolves.toBe('compact');
    expect(DEFAULT_COPY_MODE).toBe('compact');
  });

  it('非法值回退简洁模式', async () => {
    storageLocal.get.mockResolvedValue({ [STORAGE_KEYS.copyMode]: 'compact-plus' });
    await expect(loadCopyMode()).resolves.toBe('compact');
  });

  it('读取异常回退简洁模式', async () => {
    storageLocal.get.mockRejectedValue(new Error('boom'));
    await expect(loadCopyMode()).resolves.toBe('compact');
  });
});

describe('saveCopyMode', () => {
  it('写入简洁模式并返回 true', async () => {
    storageLocal.set.mockResolvedValue(undefined);

    await expect(saveCopyMode('compact')).resolves.toBe(true);
    expect(storageLocal.set).toHaveBeenCalledWith({ [STORAGE_KEYS.copyMode]: 'compact' });
  });

  it('写入详细模式（内部值 normal）并返回 true', async () => {
    storageLocal.set.mockResolvedValue(undefined);

    await expect(saveCopyMode('normal')).resolves.toBe(true);
    expect(storageLocal.set).toHaveBeenCalledWith({ [STORAGE_KEYS.copyMode]: 'normal' });
  });

  it('非法模式不写入并返回 false', async () => {
    await expect(saveCopyMode('weird' as never)).resolves.toBe(false);
    expect(storageLocal.set).not.toHaveBeenCalled();
  });

  it('写入异常返回 false', async () => {
    storageLocal.set.mockRejectedValue(new Error('boom'));
    await expect(saveCopyMode('compact')).resolves.toBe(false);
  });
});


describe('area-select-scope 默认值与规范化', () => {
  it('默认仅包含父元素（top-level）', () => {
    expect(DEFAULT_AREA_SELECT_SCOPE).toBe('top-level');
    expect(isAreaSelectScope('top-level')).toBe(true);
    expect(isAreaSelectScope('all')).toBe(true);
    expect(isAreaSelectScope('deepest')).toBe(false);
  });

  it('缺失或非法值回退 top-level，all 保持不变', () => {
    expect(normalizeAreaSelectScope(undefined)).toBe('top-level');
    expect(normalizeAreaSelectScope('')).toBe('top-level');
    expect(normalizeAreaSelectScope('children')).toBe('top-level');
    expect(normalizeAreaSelectScope('all')).toBe('all');
    expect(normalizeAreaSelectScope('top-level')).toBe('top-level');
  });
});

describe('loadAreaSelectScope', () => {
  it('读取已保存的 all 与 top-level', async () => {
    storageLocal.get.mockResolvedValue({ [STORAGE_KEYS.areaSelectScope]: 'all' });
    await expect(loadAreaSelectScope()).resolves.toBe('all');
    expect(storageLocal.get).toHaveBeenCalledWith(STORAGE_KEYS.areaSelectScope);

    storageLocal.get.mockResolvedValue({ [STORAGE_KEYS.areaSelectScope]: 'top-level' });
    await expect(loadAreaSelectScope()).resolves.toBe('top-level');
  });

  it('缺失、非法值或读取异常时回退 top-level', async () => {
    storageLocal.get.mockResolvedValue({});
    await expect(loadAreaSelectScope()).resolves.toBe('top-level');

    storageLocal.get.mockResolvedValue({ [STORAGE_KEYS.areaSelectScope]: 'weird' });
    await expect(loadAreaSelectScope()).resolves.toBe('top-level');

    storageLocal.get.mockRejectedValue(new Error('boom'));
    await expect(loadAreaSelectScope()).resolves.toBe('top-level');
  });
});

describe('saveAreaSelectScope', () => {
  it('写入合法策略并返回 true', async () => {
    storageLocal.set.mockResolvedValue(undefined);

    await expect(saveAreaSelectScope('all')).resolves.toBe(true);
    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.areaSelectScope]: 'all',
    });
  });

  it('非法策略不写入并返回 false', async () => {
    await expect(saveAreaSelectScope('weird' as never)).resolves.toBe(false);
    expect(storageLocal.set).not.toHaveBeenCalled();
  });

  it('写入异常返回 false', async () => {
    storageLocal.set.mockRejectedValue(new Error('boom'));
    await expect(saveAreaSelectScope('all')).resolves.toBe(false);
  });
});
