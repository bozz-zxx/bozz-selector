/**
 * 统一调试日志工具。
 *
 * 约定：
 * - 所有模块通过 createLogger('module-name') 创建带统一前缀 `[vpb][module-name]` 的 logger；
 * - 日志内部全部 try/catch，任何异常（localStorage 不可用、console 被改写等）都不会影响插件逻辑；
 * - 默认开启；在 localStorage 写入 `vpb:debug-log = '0' | 'off' | 'false'` 可临时关闭；
 * - 测试环境（Vitest / NODE_ENV=test）自动静默，避免测试输出被日志淹没；
 * - 调用方只传精简摘要，不要直接打印完整 DOM/大段 HTML。
 */
export type DebugLogLevel = 'log' | 'info' | 'warn' | 'error';

export interface DebugLogger {
  log: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

/** 调试日志开关：localStorage 键值 */
export const DEBUG_LOG_STORAGE_KEY = 'vpb:debug-log';

/** 读取是否处于测试环境；兼容 Node（process.env）与浏览器（globalThis.process 可能不存在） */
function isTestEnvironment(): boolean {
  try {
    const g = globalThis as {
      process?: { env?: Record<string, string | undefined> };
    };
    const env = g.process?.env;
    if (!env) return false;
    return Boolean(
      env.VITEST ||
        env.NODE_ENV === 'test' ||
        env.MODE === 'test' ||
        env.VITEST_WORKER_ID,
    );
  } catch {
    return false;
  }
}

/** 当前是否输出日志：测试环境静默；localStorage 显式关闭时静默；其余默认开启 */
export function isDebugLogEnabled(): boolean {
  try {
    if (isTestEnvironment()) return false;
    if (typeof localStorage !== 'undefined') {
      const value = localStorage.getItem(DEBUG_LOG_STORAGE_KEY);
      if (value === '0' || value === 'off' || value === 'false') return false;
    }
    return true;
  } catch {
    // localStorage 被禁用/安全策略拒绝时按默认开启处理，但后续输出仍有 try/catch
    return !isTestEnvironment();
  }
}

function write(level: DebugLogLevel, moduleName: string, args: unknown[]): void {
  try {
    if (!isDebugLogEnabled()) return;
    if (typeof console === 'undefined') return;
    const output = console[level];
    if (typeof output !== 'function') return;
    const prefix = `[vpb][${moduleName}]`;
    output.apply(console, [prefix, ...args]);
  } catch {
    // 日志绝不能抛错打断插件流程
  }
}

export function createLogger(moduleName: string): DebugLogger {
  const name = moduleName || 'unknown';
  return {
    log: (...args: unknown[]) => write('log', name, args),
    info: (...args: unknown[]) => write('info', name, args),
    warn: (...args: unknown[]) => write('warn', name, args),
    error: (...args: unknown[]) => write('error', name, args),
  };
}

/** 生成元素的可读短标识（不输出整段 HTML）：tag#id.class */
export function describeElement(element: Element | null | undefined): string {
  try {
    if (!element) return '(null)';
    const tag = element.tagName ? element.tagName.toLowerCase() : 'node';
    const id = element.id ? `#${element.id}` : '';
    let className = '';
    const raw = (element as Element & { className?: unknown }).className;
    if (typeof raw === 'string' && raw.trim()) {
      const first = raw.trim().split(/\s+/).slice(0, 2).join('.');
      className = `.${first}`;
    }
    const label = `${tag}${id}${className}`;
    return label.length > 80 ? `${label.slice(0, 80)}…` : label;
  } catch {
    return '(element)';
  }
}

/** 将任意错误转为简短可读文本 */
export function describeError(error: unknown): string {
  try {
    if (error instanceof Error) return `${error.name}: ${error.message}`;
    if (typeof error === 'string') return error.slice(0, 200);
    return String(error);
  } catch {
    return '(unknown error)';
  }
}
