import { createLogger } from '../../../core/logger';

const logger = createLogger('page-path');

export interface PagePathSyncOptions {
  /** 读取当前页面路径（与复制内容开头的页面路径保持同一口径） */
  getPath: () => string;
  /** 路径变化时回调，仅在路径实际变化时触发 */
  onChange: (path: string) => void;
  win?: Window;
  doc?: Document;
  /** 浏览器不支持 Navigation API 时的兜底轮询间隔（ms），设为 0 可关闭 */
  pollIntervalMs?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 200;

/**
 * 订阅当前页面路径变化（SPA 同文档导航 + 浏览器前进后退 + 标签页切回）。
 *
 * 注意：Navigation API 的 `navigate` 事件在 URL 更新之前触发，此时读取 location
 * 拿到的仍是上一次的路径，会造成路径条滞后一次；因此只监听 URL 更新后的
 * `currententrychange` 事件。对于不支持 Navigation API 的浏览器，用短轮询兜底
 * 捕捉 pushState / replaceState 这类不会触发 popstate 的导航。
 */
export function subscribePagePathChanges(options: PagePathSyncOptions): () => void {
  const win = options.win ?? window;
  const doc = options.doc ?? win.document;
  let lastPath = options.getPath();
  logger.log('subscribePagePathChanges 初始化', {
    initialPath: lastPath,
    hasNavigationApi: Boolean((win as Window & { navigation?: EventTarget }).navigation),
  });

  const sync = () => {
    const nextPath = options.getPath();
    if (nextPath === lastPath) return;
    logger.log('页面路径变化', { from: lastPath, to: nextPath });
    lastPath = nextPath;
    options.onChange(nextPath);
  };

  win.addEventListener('popstate', sync);
  win.addEventListener('hashchange', sync);
  win.addEventListener('pageshow', sync);
  win.addEventListener('focus', sync);
  doc.addEventListener('visibilitychange', sync);

  const navigation = (win as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener('currententrychange', sync);

  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  let timer: number | null = null;
  if (!navigation && pollIntervalMs > 0) {
    timer = win.setInterval(sync, pollIntervalMs);
    logger.log('无 Navigation API，启用路径轮询兜底', { pollIntervalMs });
  }

  return () => {
    logger.log('取消页面路径变化订阅', { lastPath });
    win.removeEventListener('popstate', sync);
    win.removeEventListener('hashchange', sync);
    win.removeEventListener('pageshow', sync);
    win.removeEventListener('focus', sync);
    doc.removeEventListener('visibilitychange', sync);
    navigation?.removeEventListener('currententrychange', sync);
    if (timer !== null) {
      win.clearInterval(timer);
    }
  };
}
