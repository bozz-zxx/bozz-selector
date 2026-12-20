import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'bozz-selector',
    description: '在网页中选择 DOM 元素，自动提取结构与文本，组合成完整的 AI 编程提示词。',
    permissions: ['storage', 'activeTab', 'clipboardWrite'],
    host_permissions: ['<all_urls>'],
    action: {
      default_title: 'bozz-selector',
    },
  },
});
