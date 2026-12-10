import {normalizeChipApp, normalizeChipAppVersion} from '../../shared/chip-app-policy.js';
import {checkedChipStorage, createChipAppBridge} from './chipAppBridge.mjs';

export function wizardPrice(value) {
  const text = String(value ?? '').trim();
  if (!/^(0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text)) throw new Error('Enter a USD price with no more than two decimal places.');
  const [whole, fraction = ''] = text.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > 100000000) throw new Error('Enter a price from $0.01 to $1,000,000 USD.');
  return cents / 100;
}

export function wizardFields(fields) {
  const model = fields.pricing_model;
  if (!['free', 'one-time', 'subscription', 'freemium'].includes(model)) throw new Error('Choose a pricing model.');
  if (!String(fields.name || '').trim()) throw new Error('Give your Chip a name.');
  const billing = ['free', 'one-time'].includes(model) ? 'one-time' : fields.billing_period;
  if (!['one-time', 'monthly', 'yearly'].includes(billing) || (model === 'subscription' && billing === 'one-time')) throw new Error('Choose a monthly or yearly subscription interval.');
  if (!String(fields.support_contact || '').trim()) throw new Error('Add a support email or contact URL.');
  if (!String(fields.license || '').trim()) throw new Error('Describe your license and distribution rights.');
  return {...fields, name: fields.name.trim(), price: model === 'free' ? 0 : wizardPrice(fields.price), billing_period: billing, app_version: normalizeChipAppVersion(fields.app_version), support_contact: fields.support_contact.trim(), license: fields.license.trim()};
}

export function wizardPartialFields(fields) {
  const result = {...fields};
  if (fields.pricing_model === 'free') result.price = 0;
  else if (String(fields.price ?? '').trim() === '') delete result.price;
  else result.price = wizardPrice(fields.price);
  return result;
}

export function wizardUpdateField(fields, key, value) {
  const next = {...fields, [key]:value};
  if (key === 'pricing_model') {
    if (['free','one-time'].includes(value)) next.billing_period = 'one-time';
    else if (value === 'subscription' && !['monthly','yearly'].includes(next.billing_period)) next.billing_period = 'monthly';
  }
  return next;
}

export function wizardPreviewApp(result) {
  return normalizeChipApp({type:'platform', package_id:result?.package_id, sha256:result?.package_sha256,
    url:result?.launch_url, version:result?.fields?.app_version, permissions:['storage']});
}

// A builder preview never calls merchant APIs or grants app services. Each
// mount gets independent memory and an exact frame/session-bound bridge.
export function createWizardPreviewBridge({result, draftId, session, getFrameWindow, onConnected}) {
  const app = wizardPreviewApp(result);
  let memory = {data:{}, revision:0};
  return createChipAppBridge({origin:'null', app, session, getFrameWindow,
    context:async () => ({merchant_id:'builder-preview', merchant_name:'Sample merchant · temporary preview', chip_id:String(draftId), chip_name:result.fields.name || 'Draft Chip'}),
    getStorage:async () => memory,
    setStorage:async value => {
      if (value.revision !== memory.revision) throw Object.assign(new Error('Preview data changed.'), {status:409});
      memory = {data:checkedChipStorage(value.data), revision:memory.revision+1};
      return memory;
    }, onConnected});
}

export function wizardAssetUrl(value, result) {
  try {
    const app = wizardPreviewApp(result), url = new URL(value);
    const base = app.url.slice(0, app.url.lastIndexOf('/') + 1);
    return url.href.startsWith(base) && !url.username && !url.password && !url.hash && !url.search ? url.href : null;
  } catch { return null; }
}
