import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { vibecools } from './src/index.ts';

export default defineConfig({
  devtools: {
    apply: 'serve',
  },
  plugins: [react(), vibecools()],
});
