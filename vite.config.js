import path from 'node:path';
import {paymentScriptIntegrity} from './scripts/payment-script-integrity.mjs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import uiTranslationPlugin from './scripts/ui-translation-plugin.mjs';
import {uiTranslationCatalogPlugin} from './scripts/generate-ui-translations.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// A failed cross-origin @import makes Chromium reject the entire lazy
// stylesheet and prevents signup from loading. Keep the adapter's local
// styles and its existing system font fallbacks.
const localWalletStyles = {
  name: 'opentill-local-wallet-styles',
  enforce: 'pre',
  transform(code, id) {
    if (!id.replaceAll('\\', '/').endsWith('/@solana/wallet-adapter-react-ui/styles.css')) return;
    return code.replace(/^@import url\(['"]https:\/\/fonts\.googleapis\.com\/css2\?family=DM\+Sans[^'"]*['"]\);/m, '');
  },
};

export default defineConfig({
  plugins: [paymentScriptIntegrity(),localWalletStyles,uiTranslationCatalogPlugin(),react({babel:{plugins:[uiTranslationPlugin]}})],
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  server: { host: '127.0.0.1', port: 5173, strictPort: true, cors: false, fs: { strict: true } },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, cors: false },
});
