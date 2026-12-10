import { createSSRApp } from 'vue';
import App from './App.vue';
import { registerVisitorRecovery } from './visitor-access.ts';

/** Register visitor pages and the separate editor preview on the uni-app routes. */
function registerPublicPaths() {
  type PageRoute = { path: string; alias?: string; meta: Record<string, unknown> };
  const { __uniRoutes: routes, __uniConfig: config } = window as unknown as {
    __uniRoutes: PageRoute[];
    __uniConfig: { tabBar?: { shown: boolean } };
  };
  // Keep the runtime's tab lifecycle without rendering a second bar or reserving its height.
  if (config.tabBar) config.tabBar.shown = false;
  const paths = { Catalog: '/catalog', HotNew: '/hot-new', Contact: '/contact', Product: '/products', Preview: '/preview', Login: '/login' };
  for (const [page, path] of Object.entries(paths)) {
    const registered = routes.find(route => route.path === `/pages/${page}`);
    if (registered && !routes.some(route => route.path === path)) routes.push({ ...registered, path });
  }
}

/** uni-app 的 H5 启动入口，不安装管理会话或后台组件。 */
export function createApp() {
  registerPublicPaths();
  registerVisitorRecovery();
  return { app: createSSRApp(App) };
}
