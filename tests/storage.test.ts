import { describe, expect, it, vi } from 'vitest';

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

import { getContentStorageKey, getPageKey, STORAGE_KEYS } from '../core/storage';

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
