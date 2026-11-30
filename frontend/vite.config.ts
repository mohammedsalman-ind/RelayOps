import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

function workspaceGraft(host: string | undefined): Plugin {
  const id = 'virtual:flowtask-workspace-graft';
  const internalId = '\0' + id;
  return {
    name: 'flowtask-workspace-graft',
    resolveId: (source) => source === id ? internalId : undefined,
    load(source) {
      if (source !== internalId) return;
      if (!host) return 'export const getProjectProgress = undefined;';
      const url = new URL(host);
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (url.username || url.password || url.search || url.hash
        || (url.protocol !== 'wss:' && !(local && url.protocol === 'ws:'))) throw new Error('Invalid VITE_FLOWTASK_GRAFT_WS_URL.');
      return `
        import { GraftConfig, WorkspaceService } from '@graft/npm-flowtask-receivers';
        GraftConfig.host = ${JSON.stringify(url.href)};
        GraftConfig.stateless = false;
        export const getProjectProgress = (credential, projectId) =>
          WorkspaceService.getProjectProgress(credential, projectId);
      `;
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), workspaceGraft(loadEnv(mode, process.cwd()).VITE_FLOWTASK_GRAFT_WS_URL)],
  oxc: { include: /\.[jt]sx?$/, exclude: [] },
  server: { host: 'localhost', port: 5173, strictPort: true },
  resolve: {
    extensions: ['.web.tsx', '.web.ts', '.web.jsx', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.json'],
    alias: [
      { find: /^react-native$/, replacement: 'react-native-web' },
      { find: '@', replacement: fileURLToPath(new URL('./src/new-ui', import.meta.url)) },
      { find: 'expo-router', replacement: fileURLToPath(new URL('./src/new-ui/web-router.tsx', import.meta.url)) },
    ],
  },
}))
