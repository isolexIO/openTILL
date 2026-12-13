import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const read = path => readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
const source = read('components/feedback/FeedbackButton.jsx');
const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
const require = createRequire(import.meta.url);
const merchant = { id: 'operator', role: 'merchant_owner', merchant_id: 'shop' };

function render(user, pathname = '/SystemMenu') {
  const modules = {
    'react-router-dom': { useLocation: () => ({ pathname }) },
    '@/lib/AuthContext': { useAuth: () => ({ user }) },
    '@/api/openTILLClient': {},
    '@/components/ui/dialog': {
      Dialog: ({ children }) => children,
      DialogTrigger: ({ children }) => children,
      DialogContent: ({ className, style }) => React.createElement('div', { className, style }),
      DialogHeader: 'header', DialogTitle: 'h2', DialogDescription: 'p', DialogFooter: 'footer',
    },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/label': { Label: 'label' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
    'lucide-react': { MessageSquare: 'svg', Loader2: 'svg', Star: 'svg', CheckCircle2: 'svg' },
  };
  const module = { exports: {} };
  runInNewContext(code, { module, require: key => modules[key] || require(key) });
  return renderToStaticMarkup(React.createElement(module.exports.default));
}

test('feedback lives in public and authenticated footers, outside the app shell and bottom tabs', () => {
  assert.doesNotMatch(read('App.jsx'), /FeedbackButton|CherryChatWidget/);
  for (const file of ['components/layout/PublicFooter.jsx', 'Layout.jsx']) {
    const code = read(file);
    assert.equal((code.match(/<FeedbackButton\b/g) || []).length, 1, file);
    const footer = code.match(/<footer\b[^>]*>[\s\S]*?<\/footer>/g)?.find(value => value.includes('<FeedbackButton'));
    assert.ok(footer, file);
    assert.doesNotMatch(footer.match(/^<footer\b[^>]*>/)[0], /\b(?:fixed|absolute|sticky)\b/);
  }
  for (const file of ['components/mobile/MobileBottomNav.jsx', 'components/smpf/WalletBottomNav.jsx', 'pages/POS.jsx']) {
    assert.doesNotMatch(read(file), /FeedbackButton|CherryChatWidget/);
  }
});

test('merchant feedback uses a normal-flow touch target and a scrollable inset-aware dialog', () => {
  const html = render(merchant);
  assert.match(html, /<button type="button".*aria-label="Leave feedback"/);
  assert.match(html, /min-h-11/);
  assert.doesNotMatch(html, /\b(?:fixed|absolute|sticky|customer-feedback-button)\b/);
  assert.match(html, /overflow-y-auto/);
  assert.match(html, /100dvh/);
  for (const inset of ['top', 'right', 'bottom', 'left']) {
    assert.ok(html.includes('env(safe-area-inset-' + inset));
  }
});

test('guest and unsupported sessions get an inline email link without account or page details', () => {
  for (const user of [null, { role: 'merchant_owner' }, { role: 'customer' }, { ...merchant, demo_session: true }, { ...merchant, is_impersonating: true }]) {
    const html = render(user, '/home');
    assert.match(html, /href="mailto:support@openTILL.io\?subject=openTILL%20feedback"/);
    assert.doesNotMatch(html, /<button|\bfixed\b|operator|\/home/);
  }
  assert.equal(render(merchant, '/SuperAdmin'), '');
});
