import {useEffect, useState} from 'react';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {Copy, Download} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';

export default function MerchantMarketingTools({merchantId, onClose}) {
  const [message, setMessage] = useState('');
  const [menu, setMenu] = useState(null);
  const [status, setStatus] = useState('');
  const [includeLink, setIncludeLink] = useState(true);
  useEffect(() => {
    let current = true;
    async function loadMenu() {
      try {
        const data = await openTILL.publicOnlineMenu(merchantId);
        if (!data?.success || data.demo || data.merchant?.id !== merchantId) throw Error();
        const url = new URL('/OnlineMenu', window.location.origin);
        url.searchParams.set('merchant_id', merchantId);
        const code = await import('qrcode');
        const qr = await code.default.toDataURL(url.href, {width: 640, margin: 4});
        if (current) setMenu({url: url.href, qr});
      } catch {
        if (current) setMenu(false);
      }
    }
    loadMenu();
    return () => {current = false;};
  }, [merchantId]);

  const text = [message.trim(), includeLink && menu?.url].filter(Boolean).join('\n');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied. Paste the promotion where you want to share it.');
    } catch {
      setStatus('Select the preview text and copy it manually.');
    }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Marketing Tools</DialogTitle>
        <DialogDescription>Draft a promotion for your customers. Nothing is sent or published here.</DialogDescription>
      </DialogHeader>
      <label className="grid gap-2 text-sm font-semibold">Promotion
        <textarea rows={3} maxLength={1200} value={message} className="rounded-md border bg-transparent p-3 font-normal"
          placeholder="Try our new lunch menu this Friday!" onChange={event => {setMessage(event.target.value); setStatus('');}} />
      </label>
      {menu === null ? <p role="status">Checking your public menu…</p> : menu ?
        <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
          <img alt="QR code for your public menu" src={menu.qr} className="h-24 w-24" />
          <div className="grid gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={includeLink}
              onChange={event => {setIncludeLink(event.target.checked); setStatus('');}}/>Include menu link</label>
            <a href={menu.url} className="underline" target="_blank" rel="noopener noreferrer">Preview public menu</a>
            <a href={menu.qr} download="opentill-menu.png" className="flex items-center gap-1 font-semibold underline"><Download size={16}/>Download menu QR</a>
          </div>
        </div> : <p className="text-sm">Your menu link couldn’t be verified. You can still copy a text promotion. Check online ordering under <a href="/Settings" className="underline">Settings → General</a>.</p>}
      {text && <section className="rounded-lg bg-slate-100 p-3 text-sm text-slate-900">
        <h3 className="font-semibold">Preview</h3>
        <p className="mt-1 select-text whitespace-pre-wrap break-words">{text}</p>
      </section>}
      <Button onClick={copy} disabled={!text || menu === null}><Copy className="mr-2 h-4 w-4"/>Copy promotion</Button>
      <p role="status" className="text-sm">{status}</p>
    </DialogContent>
  </Dialog>;
}
