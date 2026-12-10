import React, { useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { Button } from '@/components/ui/button';

export default function ReceiptSettings({merchant, onSaved}) {
  const [draft,setDraft] = useState(merchant.receipt_branding || {logo:'',mode:'none',url:''});
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  function change(patch) { setDraft(previous=>({...previous,...patch})); setMessage(''); }
  async function upload(file) {
    if (!file) return;
    setBusy(true);
    let bitmap;
    try {
      if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 5*1024*1024) throw Error('Choose a PNG, JPEG or WebP under 5 MB.');
      bitmap = await createImageBitmap(file);
      const scale = Math.min(1,384/bitmap.width,256/bitmap.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(bitmap.width*scale));
      canvas.height = Math.max(1,Math.round(bitmap.height*scale));
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
      change({logo:canvas.toDataURL('image/png')});
    } catch(e) { setMessage(e.message); } finally { bitmap?.close(); setBusy(false); }
  }
  async function save(e) {
    e.preventDefault(); setBusy(true);
    try {
      const {data} = await openTILL.functions.invoke('saveReceiptBranding',{merchant_id:merchant.id,...draft});
      if (!data.success) throw Error(data.error || 'Could not save receipt');
      onSaved(data.branding); setMessage('Receipt settings saved.');
    } catch(e) { setMessage(e.message); } finally { setBusy(false); }
  }
  return <form onSubmit={save} className="space-y-5 p-4 max-w-xl">
    <h2 className="font-bold text-xl">Receipts</h2>
    <label className="block">Merchant logo<input type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" className="block mt-2" onChange={e=>upload(e.target.files[0])}/></label>
    {draft.logo && <div><img alt="Receipt logo preview" src={draft.logo} className="max-w-40 max-h-20 bg-white p-2"/><button type="button" disabled={busy} className="underline" onClick={()=>change({logo:''})}>Remove logo</button></div>}
    <label className="block">Footer QR code<select className="block border rounded p-2 mt-1 bg-background" value={draft.mode} onChange={e=>change({mode:e.target.value,url:''})}>
      <option value="none">No QR code</option><option value="receipt">This receipt</option><option value="order">Order online</option><option value="custom">Custom link</option></select></label>
    {['order','custom'].includes(draft.mode) && <label className="block">{draft.mode==='order'?'Your online ordering page':'Custom destination'}<input required type="url" pattern="https://.+" maxLength={1000} placeholder="https://" className="block w-full border rounded p-2 mt-1 bg-background" value={draft.url} onChange={e=>change({url:e.target.value})}/></label>}
    <Button disabled={busy}>Save receipt settings</Button><p role="status">{message}</p>
  </form>;
}
