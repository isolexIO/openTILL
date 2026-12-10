import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import uiTranslationPlugin from './scripts/ui-translation-plugin.mjs';
import {uiTranslationCatalogPlugin} from './scripts/generate-ui-translations.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [uiTranslationCatalogPlugin(),react({babel:{plugins:[uiTranslationPlugin]}})],
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  server: { host: '0.0.0.0', port: 5173 },
});
