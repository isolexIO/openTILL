import React, {useEffect, useRef, useState} from 'react';
import {Card, CardContent, CardHeader, CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Check, Copy, Loader2, Upload} from 'lucide-react';
import {useToast} from '@/components/ui/use-toast';
import {ambassadorBrandingRequest} from '@/lib/ambassadorBrandingClient';
import {faviconUrl} from '@/lib/browserFavicon';
import {publicWebUrl} from '@/lib/ambassadorBranding';

const fields=dealer=>({logo_url:dealer?.logo_url||'',favicon_url:dealer?.favicon_url||'',primary_color:dealer?.primary_color||'#7B2FD6',secondary_color:dealer?.secondary_color||'#0FD17A'});
export default function DealerBrandingSettings({dealer,onUpdate}){
  const {toast}=useToast();
  const [form,setForm]=useState(()=>fields(dealer)),[baseline,setBaseline]=useState(()=>fields(dealer));
  const [saving,setSaving]=useState(false),[uploading,setUploading]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [copied,setCopied]=useState(''),[failedPreview,setFailedPreview]=useState('');
  const generation=useRef(0);
  useEffect(()=>{generation.current++;setForm(fields(dealer));setBaseline(fields(dealer));setError('');setMessage('');setSaving(false);setUploading(false);return ()=>{generation.current++;};},[dealer.id]);
  const busy=saving||uploading;
  const changed=Object.keys(form).some(key=>form[key]!==baseline[key]);
  const logo=publicWebUrl(form.logo_url,{relative:true}),favicon=faviconUrl(form.favicon_url);
  function change(key,value){setForm(previous=>({...previous,[key]:value}));setError('');setMessage('');setFailedPreview('');}
  async function save(event){
    event.preventDefault();setSaving(true);setError('');setMessage('');const current=generation.current;
    try{
      const updates=Object.fromEntries(Object.entries(form).filter(([key,value])=>value!==baseline[key]));
      const result=await ambassadorBrandingRequest(dealer.id,{updates});
      if(current!==generation.current)return;
      const saved=fields(result.dealer);setForm(saved);setBaseline(saved);setMessage('Branding saved. Your favicon is now applied.');
      toast({title:'Branding saved',description:'Your favicon and branding settings have been saved.'});
      await onUpdate?.();
    }catch(err){if(current===generation.current)setError(err.name==='TimeoutError'?'Saving took too long. Reload to check your saved settings before retrying.':err.message);}
    finally{if(current===generation.current)setSaving(false);}
  }
  async function uploadIcon(event){
    const file=event.target.files?.[0];event.target.value='';if(!file)return;
    setError('');setMessage('');
    if(file.size>2*1024*1024){setError('Choose a PNG no larger than 2 MB.');return;}
    if(file.type&&file.type!=='image/png'){setError('Choose a PNG image for the favicon.');return;}
    const current=generation.current;setUploading(true);
    try{
      const result=await ambassadorBrandingRequest(dealer.id,{file});
      if(current!==generation.current)return;
      if(!faviconUrl(result.url))throw Error('The uploaded icon URL could not be verified.');
      setForm(previous=>({...previous,favicon_url:result.url}));setFailedPreview('');
      setMessage('Icon uploaded. Choose Save Branding Settings to apply it.');
    }catch(err){if(current===generation.current)setError(err.message||'The icon could not be uploaded.');}
    finally{if(current===generation.current)setUploading(false);}
  }
  async function copy(value,key){try{await navigator.clipboard.writeText(value);setCopied(key);setTimeout(()=>setCopied(''),2000);}catch{setError('Copy failed. You can select and copy the color code manually.');}}
  return <form onSubmit={save} className="space-y-6">
    <fieldset disabled={busy} className="space-y-6 min-w-0">
      <Card><CardHeader><CardTitle>Logos & Icons</CardTitle></CardHeader><CardContent className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label htmlFor="ambassador-logo-url" className="text-sm font-medium block mb-2">Logo URL</label>
            <Input id="ambassador-logo-url" value={form.logo_url} onChange={event=>change('logo_url',event.target.value)} placeholder="https://example.com/logo.png" maxLength={2048}/>
            <p className="text-xs text-gray-600 dark:text-gray-300 mt-2">Use an HTTPS image URL. Recommended: 200 × 50 px or larger.</p>
            {logo&&<div className="mt-3 p-3 bg-white rounded border"><p className="text-xs text-gray-600 mb-2">Logo preview</p><img src={logo} alt="Ambassador logo preview" referrerPolicy="no-referrer" className="h-12 max-w-full object-contain"/></div>}
          </div>
          <div>
            <label htmlFor="ambassador-favicon-url" className="text-sm font-medium block mb-2">Favicon URL</label>
            <Input id="ambassador-favicon-url" value={form.favicon_url} onChange={event=>change('favicon_url',event.target.value)} placeholder="Upload a PNG or paste an HTTPS image URL" maxLength={2048}/>
            <label htmlFor="ambassador-favicon-file" className="mt-4 mb-2 inline-flex items-center gap-2 text-sm font-semibold"><Upload className="w-4 h-4"/>Upload favicon PNG</label>
            <Input id="ambassador-favicon-file" type="file" accept="image/png,.png" onChange={uploadIcon} className="h-auto py-2" aria-describedby="favicon-help"/>
            <p id="favicon-help" className="text-xs text-gray-600 dark:text-gray-300 mt-2">Square PNG, 32–1024 px, up to 2 MB. Upload first, then save.</p>
            {uploading&&<p role="status" className="mt-3 flex items-center gap-2 text-sm"><Loader2 className="w-4 h-4 animate-spin"/>Uploading icon…</p>}
            {favicon&&<div className="mt-3 p-3 bg-white rounded border"><p className="text-xs text-gray-600 mb-2">Favicon preview</p><img src={favicon} alt="Ambassador favicon preview" referrerPolicy="no-referrer" onError={()=>setFailedPreview(favicon)} className="h-12 w-12 object-contain"/>{failedPreview===favicon&&<p className="mt-2 text-xs text-red-700">This image could not be loaded. Check the URL or upload a PNG.</p>}</div>}
            <p className="mt-3 text-xs text-gray-600 dark:text-gray-300">Used in your ambassador dashboard and referred signup pages. Clear the URL and save to use the default icon.</p>
          </div>
        </div>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Brand Colors</CardTitle></CardHeader><CardContent>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">{[['primary_color','Primary Color'],['secondary_color','Secondary Color']].map(([key,label])=><div key={key}>
          <label htmlFor={'ambassador-'+key} className="block text-sm font-medium mb-2">{label}</label>
          <div className="flex items-center gap-3">
            <input type="color" aria-label={label+' picker'} value={/^#[a-f\d]{6}$/i.test(form[key])?form[key]:'#000000'} onChange={event=>change(key,event.target.value)} className="w-16 h-10 rounded cursor-pointer shrink-0"/>
            <Input id={'ambassador-'+key} value={form[key]} onChange={event=>change(key,event.target.value)} pattern="#[a-fA-F0-9]{6}" title="Use a six-digit hex color, such as #7B2FD6" maxLength={7} required className="max-w-40"/>
            <Button type="button" variant="ghost" size="icon" onClick={()=>copy(form[key],key)} aria-label={'Copy '+label.toLowerCase()}>{copied===key?<Check className="w-4 h-4 text-green-600"/>:<Copy className="w-4 h-4"/>}</Button>
          </div>
        </div>)}</div>
      </CardContent></Card>
      {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {message&&<p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
      <div className="flex justify-end"><Button type="submit" disabled={!changed||busy} size="lg" className="gap-2">{saving&&<Loader2 className="w-4 h-4 animate-spin"/>}{saving?'Saving…':'Save Branding Settings'}</Button></div>
    </fieldset>
  </form>;
}
