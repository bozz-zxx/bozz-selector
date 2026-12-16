import { createRoot } from 'react-dom/client';
import type { AppController } from '../app-controller';
import { createLogger } from '../../../core/logger';
import { App } from './App';

const logger = createLogger('mount');
import './style.css';

export interface MountedEditor {
  unmount: () => void;
}

/** 在 Shadow DOM 容器中挂载 React 编辑器 */
export function mountEditor(container: HTMLElement, controller: AppController): MountedEditor {
  logger.log('mountEditor 挂载 React 编辑器', {
    container: container.tagName?.toLowerCase() ?? 'unknown',
    mode: controller.mode,
  });
  const root = createRoot(container);
  root.render(<App controller={controller} />);

  return {
    unmount: () => {
      logger.log('mountEditor 安排卸载 React 编辑器');
      // 延后卸载，避免在事件回调执行过程中同步卸载 React 树
      setTimeout(() => root.unmount(), 0);
    },
  };
}
