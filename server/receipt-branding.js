import QRCode from 'qrcode';
import { PNG } from 'pngjs';
import { fail } from './workflow-store.js';

export function validateBranding(input = {}) {
  const { mode = 'none', logo = '', url = '' } = input;
  if (!['none','receipt','order','custom'].includes(mode)) throw fail(400,'Choose a QR destination');
  let destination = '';
  if (mode === 'order' || mode === 'custom') {
    let target;
    try { target = new URL(url); } catch {}
    if (!target || target.protocol !== 'https:' || target.username || target.password || target.href.length > 1000) throw fail(400,'Enter a complete HTTPS link');
    destination = target.href;
  }
  let image = '';
  if (logo) {
    if (typeof logo !== 'string' || logo.length > 350000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(logo)) throw fail(400,'Upload a PNG logo');
    try {
      const bytes = Buffer.from(logo.split(',')[1],'base64');
      if (bytes.length < 33 || bytes.readUInt32BE(16) > 384 || bytes.readUInt32BE(20) > 256 || bytes[28] !== 0) throw Error();
      image = 'data:image/png;base64,' + PNG.sync.write(PNG.sync.read(bytes)).toString('base64');
    } catch { throw fail(400,'Invalid receipt logo'); }
  }
  return {mode,logo:image,url:destination};
}

export async function brandReceipt(html, branding, id) {
  if (!branding) return html;
  const { logo, mode, url } = branding;
  const label = {receipt:'View this receipt',order:'Order online',custom:'Open link'}[mode];
  const target = mode === 'receipt' ? 'https://main.opentill.io/receipt/' + encodeURIComponent(id) : url;
  const qr = label && target ? await QRCode.toDataURL(target,{width:240,margin:4}) : '';
  const header = logo ? '<img alt="Merchant logo" style="display:block;max-width:55%;max-height:90px;margin:20px auto" src="'+logo+'">' : '';
  const footer = qr ? '<footer style="text-align:center;break-inside:avoid;padding:12px"><a rel="noreferrer" href="'+target.replace(/[&"<>]/g,c=>({'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;'}[c]))+'"><img alt="'+label+' QR code" width="144" height="144" style="display:block;margin:auto" src="'+qr+'">'+label+'</a></footer>' : '';
  return header + html + footer;
}
