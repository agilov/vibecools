import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { claudeDevToolsPlugin } from './plugin/vite-plugin-claude-devtools.ts';

export default defineConfig({
  devtools: {
    apply: 'serve',
  },
  plugins: [react(), claudeDevToolsPlugin()],
});
