import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { authHref } from '../../src/lib/canonicalAuth.js';

// Render each page's JSX with inert children so the checks run offline without a
// real wallet, merchant session or employee invitation.
function page(path, dependencies = {}, runMount = false) {
  const source = readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
  const { code } = transformSync(source, { loader: 'jsx', format: 'cjs' });
  const module = { exports: {} };
  const state = [];
  let index = 0;
  const React = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useEffect(fn) { if (runMount) { runMount = false; fn(); } },
    useState(initial) {
      const key = index++;
      if (!(key in state)) state[key] = initial;
      return [state[key], next => { state[key] = next; }];
    },
  };
  const require = id => {
    if (id === 'react') return React;
    return dependencies[id] || new Proxy({ __esModule: true, default: id.split('/').at(-1) }, {
      get: (target, key) => target[key] ?? key,
    });
  };
  vm.runInNewContext(code, { module, require, React });
  return (props = {}) => {
    index = 0;
    const tree = module.exports.default(props);
    const entries = [];
    function visit(item, parent) {
      if (!item?.type) return;
      entries.push({ ...item, parent });
      item.children.forEach(child => visit(child, item));
    }
    visit(tree);
    return entries;
  };
}

test('merchant setup keeps Back and Save in flow on phones and retains the four-step workflow', async () => {
  const writes = [];
  const render = page('pages/MerchantSetup.jsx', {
    '@/lib/canonicalAuth': { authHref },
    '@/lib/i18n/useLanguage': { useLanguage: () => ({ language: 'en' }) },
    '../../shared/merchant-country.js': { merchantCountriesForLanguage: () => [], normalizeMerchantCountry: () => 'US' },
    '@/hooks/usePaymentGateways': () => ({ enabled: () => false }),
    '@/hooks/usePaymentAvailability': { usePaymentAvailability: () => ({ cardsAvailable: false }) },
    '@/api/openTILLClient': { openTILL: { merchantSetup: async body => body ? writes.push(body) : { merchant: { country: 'US', owner_email: 'test@example.test' } } } },
  }, true);
  assert.ok(render().some(node => node.props.href === '/Login'));
  await Promise.resolve();
  for (const title of ['Business basics', 'Wallet & features', 'Payments', 'Ready to trade']) {
    const nodes = render();
    assert.ok(nodes.find(node => node.type === 'h2').children.includes(title));
    const back = nodes.find(node => node.children.includes('Back'));
    const next = nodes.find(node => node.children.includes(title === 'Ready to trade' ? 'Finish setup' : 'Save and continue'));
    assert.equal(back.parent, next.parent);
    assert.match(next.parent.props.className, /flex-col.*flex-row/);
    assert.doesNotMatch(next.parent.props.className, /fixed|absolute/);
    assert.match(next.props.className, /min-h-12/);
    if (title !== 'Ready to trade') await next.props.onClick();
  }
  assert.equal(writes.length, 3);
  assert.ok(writes.every(record => !record.complete && record.payment_preference === 'cash_wallet'));
});

test('the staff action has its own phone row and still opens a fresh form through the permission gate', () => {
  const render = page('pages/Users.jsx');
  const staff = render();
  assert.equal(staff[0].props.permission, 'manage_users');
  const action = staff.find(node => node.type === 'Button' && node.children.includes('Add Employee'));
  assert.match(action.props.className, /w-full.*sm:w-auto/);
  assert.match(action.parent.props.className, /flex-col.*sm:flex-row/);
  assert.notEqual(action.parent, staff.find(node => node.type === 'WalletAttendance').parent);
  assert.match(staff.find(node => node.type === 'TabsList').props.className, /grid-cols-3/);
  action.props.onClick();
  const form = render().find(node => node.type === 'EmployeeForm');
  assert.equal(form.props.employee, null);
  assert.equal(form.props.isOpen, true);
});

test('employee details, permissions, emergency contacts and actions stack in a scrollable dialog', () => {
  const render = page('components/users/EmployeeForm.jsx');
  const nodes = render({ isOpen: true });
  const dialog = nodes.find(node => node.type === 'DialogContent');
  assert.match(dialog.props.className, /90dvh/);
  assert.match(dialog.props.className, /overflow-y-auto/);
  const grids = nodes.filter(node => node.props.className?.includes('grid-cols-1') && node.type === 'div');
  assert.equal(grids.length, 3);
  assert.ok(grids.every(grid => /sm:grid-cols-[23]/.test(grid.props.className)));
  const labels = new Set(nodes.map(node => node.props.htmlFor).filter(Boolean));
  for (const control of nodes.filter(node => ['Input', 'SelectTrigger', 'Checkbox', 'Textarea'].includes(node.type))) {
    assert.ok(control.props['aria-label'] || labels.has(control.props.id));
  }
  const submit = nodes.find(node => node.props.type === 'submit');
  assert.match(submit.parent.props.className, /flex-col.*sm:flex-row/);
  assert.ok(submit.children.includes('Create'));
  assert.ok(render({ employee: {} }).find(node => node.props.type === 'submit').children.includes('Update'));
});
