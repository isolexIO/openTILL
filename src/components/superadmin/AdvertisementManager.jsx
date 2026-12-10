import {useState,useEffect,useRef} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle,DialogFooter} from '@/components/ui/dialog';
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select';
import {Switch} from '@/components/ui/switch';
import {Textarea} from '@/components/ui/textarea';
import {Image,Code,Trash2,Plus,EyeOff,Upload,Loader2,ShieldCheck} from 'lucide-react';
import {safeWalletAdUrl} from '../../../shared/wallet-ad-policy.js';
import {manualAdPlacements} from '../../../shared/manual-ad-placements.js';
import {AD_PLACEMENTS} from '../../../shared/ad-commerce-policy.js';
import {AD_IMAGE_GUIDANCE} from '@/components/advertising/AdImageGuide';
import {uploadAdMedia} from '@/lib/adCommerceApi';
import {emptyManualAdForm,manualAdFormFromRecord,selectManualAdPlacement,updateManualAdMedia,manualAdInput} from '@/lib/manualAdCreative';
import AdCommerceAdminPanel from './AdCommerceAdminPanel';

const placementLabel=id=>AD_PLACEMENTS.find(item=>item.id===id)?.label||id;
const htmlPolicy='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src https: data:; style-src \'unsafe-inline\'; script-src \'none\'; form-action \'none\'; base-uri \'none\'">';

function ManualAdPreview({creative,title}){
  const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[creative?.type,creative?.content_url]);
  const mediaOK=creative?.type==='html'||safeWalletAdUrl(creative?.content_url);
  return <div className="flex w-full min-w-0 max-w-full aspect-[3/1] items-center justify-center overflow-hidden rounded-lg border border-slate-700 bg-slate-950">
    {failed?<p className="px-3 text-center text-xs text-amber-200">Media could not be loaded. Check this placement before approving.</p>:!creative?.content_url||!mediaOK?<p className="px-3 text-center text-xs text-slate-300">Add valid media for {placementLabel(creative?.placement)}.</p>:creative.type==='image'?<img src={creative.content_url} alt={title} className="h-full w-full object-contain" loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>:creative.type==='video'?<video key={creative.content_url} src={creative.content_url} aria-label={title} controls muted playsInline preload="metadata" className="h-full w-full object-contain" onError={()=>setFailed(true)}/>:creative.type==='html'?<iframe title={title} srcDoc={htmlPolicy+creative.content_url} sandbox="" referrerPolicy="no-referrer" className="pointer-events-none h-full w-full border-0 bg-white"/>:<Code className="h-8 w-8 text-slate-400"/>}
  </div>;
}

export default function AdvertisementManager(){
  const [ads,setAds]=useState([]),[isLoading,setIsLoading]=useState(true),[error,setError]=useState('');
  const [isDialogOpen,setIsDialogOpen]=useState(false),[editingAd,setEditingAd]=useState(null),[formData,setFormData]=useState(emptyManualAdForm);
  const [uploadingPlacement,setUploadingPlacement]=useState(''),[isSaving,setIsSaving]=useState(false),[activeMutation,setActiveMutation]=useState(''),[approvalConfirmed,setApprovalConfirmed]=useState(false),[formError,setFormError]=useState('');
  const mounted=useRef(true),uploadRequest=useRef(0),uploadController=useRef(null),fileInputs=useRef({}),saving=useRef(false),mutating=useRef(false),listRequest=useRef(0);
  const isUploading=!!uploadingPlacement,formLocked=isUploading||isSaving,busy=formLocked||!!activeMutation;

  useEffect(()=>{mounted.current=true;loadAds();return()=>{mounted.current=false;uploadRequest.current++;listRequest.current++;uploadController.current?.abort();};},[]);
  async function loadAds(){
    const request=++listRequest.current;
    setIsLoading(true);
    try{const list=await openTILL.entities.Advertisement.list('display_order');if(mounted.current&&request===listRequest.current){setAds(Array.isArray(list)?list:[]);setError('');}}
    catch(failure){if(mounted.current&&request===listRequest.current)setError('Could not load advertisements: '+failure.message);}
    finally{if(mounted.current&&request===listRequest.current)setIsLoading(false);}
  }
  function changeForm(next){setFormData(next);setApprovalConfirmed(false);setFormError('');}
  function resetDialog(){
    uploadRequest.current++;uploadController.current?.abort();uploadController.current=null;
    setIsDialogOpen(false);setEditingAd(null);setFormData(emptyManualAdForm());setUploadingPlacement('');setApprovalConfirmed(false);setFormError('');
  }
  function handleCloseDialog(){if(!saving.current)resetDialog();}
  function handleNew(){if(busy||mutating.current||saving.current||uploadController.current)return;resetDialog();setIsDialogOpen(true);}
  function handleEdit(ad){
    if(busy||mutating.current||saving.current||uploadController.current)return;
    resetDialog();setEditingAd(ad);setFormData(manualAdFormFromRecord(ad));setIsDialogOpen(true);
  }
  function choosePlacement(placement,selected){if(!formLocked)changeForm(previous=>selectManualAdPlacement(previous,placement,selected));}
  function changeMedia(placement,media){if(!formLocked)changeForm(previous=>updateManualAdMedia(previous,placement,media));}
  function reuseMedia(placement,sourcePlacement){
    const source=formData.placements.find(item=>item.placement===sourcePlacement&&item.content_url);
    if(source)changeMedia(placement,source);
  }
  async function handleFileUpload(event,placement){
    const file=event.target.files?.[0];event.target.value='';
    if(!file||formLocked||saving.current||uploadController.current)return;
    const expectedType=formData.placements.find(item=>item.placement===placement)?.type;
    if(!['image','video'].includes(expectedType)||!file.type.startsWith(expectedType+'/')){setFormError(`Please choose a ${expectedType||'supported'} file for ${placementLabel(placement)}.`);return;}
    const request=++uploadRequest.current,controller=new AbortController();uploadController.current=controller;
    setUploadingPlacement(placement);setApprovalConfirmed(false);setFormError('');
    try{
      const response=await uploadAdMedia(file,{signal:controller.signal});
      if(!mounted.current||request!==uploadRequest.current)return;
      if(!response.success||!response.id||response.type!==expectedType||!safeWalletAdUrl(response.url))throw Error('The upload response could not be verified. Try uploading again.');
      setFormData(previous=>previous.placements.some(item=>item.placement===placement&&item.type===expectedType)?updateManualAdMedia(previous,placement,{type:response.type,content_url:response.url,media_id:response.id}):previous);
    }catch(failure){if(mounted.current&&request===uploadRequest.current)setFormError('Upload failed: '+failure.message);}
    finally{if(mounted.current&&request===uploadRequest.current){setUploadingPlacement('');uploadController.current=null;}}
  }
  async function handleSubmit(event){
    event.preventDefault();if(formLocked||saving.current||mutating.current||uploadController.current)return;
    if(!approvalConfirmed){setFormError('Confirm that you approve the creative for every selected placement.');return;}
    let data;try{data={...manualAdInput(formData),approval_status:'approved'};}catch(failure){setFormError(failure.message);return;}
    saving.current=true;setIsSaving(true);setFormError('');
    try{
      if(editingAd)await openTILL.entities.Advertisement.update(editingAd.id,data);else await openTILL.entities.Advertisement.create(data);
      if(!mounted.current)return;
      await loadAds();saving.current=false;resetDialog();
    }catch(failure){if(mounted.current){setFormError('Failed to save advertisement: '+failure.message);setApprovalConfirmed(false);}}
    finally{saving.current=false;if(mounted.current)setIsSaving(false);}
  }
  async function handleDelete(id){
    if(busy||mutating.current||saving.current||uploadController.current||!confirm('Are you sure you want to delete this advertisement?'))return;
    mutating.current=true;setActiveMutation(id);setError('');
    try{await openTILL.entities.Advertisement.delete(id);if(mounted.current)await loadAds();}
    catch(failure){if(mounted.current)setError('Failed to delete advertisement: '+failure.message);}
    finally{mutating.current=false;if(mounted.current)setActiveMutation('');}
  }
  async function toggleActive(ad){
    if(busy||mutating.current||saving.current||uploadController.current)return;
    mutating.current=true;setActiveMutation(ad.id);setError('');
    try{await openTILL.entities.Advertisement.update(ad.id,{is_active:!ad.is_active,approval_status:'approved'});if(mounted.current)await loadAds();}
    catch(failure){if(mounted.current)setError('Failed to update advertisement: '+failure.message);}
    finally{mutating.current=false;if(mounted.current)setActiveMutation('');}
  }

  return <div className="space-y-6">
    <AdCommerceAdminPanel/>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-bold text-gray-900">Admin advertisements</h2><p className="text-gray-600">Publish one platform ad in multiple locations, with separate media for each placement.</p></div><Button onClick={handleNew} disabled={busy}><Plus className="mr-2 h-4 w-4"/>New Advertisement</Button></div>
    {error&&<p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
    {isLoading?<div className="py-12 text-center"><Loader2 className="mx-auto h-8 w-8 animate-spin text-purple-600"/><p className="mt-2 text-gray-600">Loading advertisements…</p></div>:!ads.length?<Card><CardContent className="py-12 text-center"><Image className="mx-auto mb-4 h-12 w-12 text-gray-400"/><p className="text-gray-600">No advertisements yet. Create your first ad!</p></CardContent></Card>:<div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2 xl:grid-cols-3">{ads.map(ad=>{
      const placements=manualAdPlacements(ad);
      return <Card key={ad.id} className="min-w-0 overflow-hidden">
        <CardHeader><CardTitle className="flex items-start justify-between gap-3 text-lg"><span className="min-w-0 break-words">{ad.title}{ad.approval_status!=='approved'&&<span className="mt-1 block text-xs font-normal text-amber-700">Awaiting approval</span>}</span><Switch aria-label={`Show ${ad.title}`} checked={ad.is_active&&ad.approval_status==='approved'} disabled={busy||ad.approval_status!=='approved'} onCheckedChange={()=>toggleActive(ad)}/></CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-3">{placements.map(item=><div key={item.placement} className="min-w-0 space-y-2"><div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="font-semibold text-gray-900">{placementLabel(item.placement)}</span><span className="capitalize text-gray-500">{item.type}</span></div><ManualAdPreview creative={item} title={`${ad.title} · ${placementLabel(item.placement)}`}/></div>)}</div>
          {!ad.is_active&&<p className="flex items-center gap-2 text-sm text-gray-600"><EyeOff className="h-4 w-4"/>Not active</p>}
          <div className="space-y-2 text-sm text-gray-600"><div className="flex justify-between gap-2"><span>Rotation time</span><span>{ad.duration_seconds}s</span></div><div className="flex justify-between gap-2"><span>Placements</span><span>{placements.length}</span></div><div className="flex justify-between gap-2"><span>Views</span><span>{ad.view_count||0}</span></div>{ad.click_count>0&&<div className="flex justify-between gap-2"><span>Clicks</span><span>{ad.click_count}</span></div>}</div>
          <div className="flex gap-2"><Button type="button" variant="outline" size="sm" onClick={()=>handleEdit(ad)} disabled={busy} className="flex-1">Edit</Button><Button type="button" variant="destructive" size="sm" aria-label={`Delete ${ad.title}`} onClick={()=>handleDelete(ad.id)} disabled={busy}><Trash2 className="h-4 w-4"/></Button></div>
        </CardContent>
      </Card>;
    })}</div>}

    <Dialog open={isDialogOpen} onOpenChange={open=>{if(!open)handleCloseDialog();}}>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-3xl overflow-y-auto" onEscapeKeyDown={event=>{if(saving.current)event.preventDefault();}}>
        <DialogHeader><DialogTitle>{editingAd?'Edit Advertisement':'New Advertisement'}</DialogTitle><DialogDescription>Select all locations for this ad, then add and approve the media for each one. Your display rules apply across the selected placements.</DialogDescription></DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <fieldset disabled={formLocked} className="min-w-0 space-y-5">
            <legend className="sr-only">Advertisement content and display rules</legend>
            <div><Label htmlFor="title">Title *</Label><Input id="title" value={formData.title} onChange={event=>changeForm({...formData,title:event.target.value})} placeholder="e.g., A special offer for our community"/></div>
            <fieldset className="space-y-3"><legend className="mb-2 font-semibold text-gray-900">Placement locations *</legend><div className="grid gap-3 sm:grid-cols-2">{AD_PLACEMENTS.map(placement=>{
              const selected=formData.placements.some(item=>item.placement===placement.id),guide=AD_IMAGE_GUIDANCE[placement.id];
              return <label key={placement.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${selected?'border-purple-400 bg-purple-50':'border-gray-300 bg-white'}`}><input type="checkbox" checked={selected} onChange={event=>choosePlacement(placement.id,event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-purple-600"/><span className="min-w-0"><span className="block text-sm font-bold text-gray-900">{placement.label}</span><span className="mt-1 block text-xs leading-relaxed text-gray-600">{placement.description}</span><span className="mt-2 block text-sm font-semibold text-purple-800">{guide?.size} px · 3:1</span></span></label>;
            })}</div></fieldset>
            {formData.placements.some(item=>item.placement==='wallet')&&<p className="rounded-lg bg-blue-50 p-3 text-sm leading-relaxed text-blue-900">Wallet ads appear below the dispenser and MoonPay blocks and follow your display rules. Wallet views and clicks are not included in the counters above.</p>}
            <div className="space-y-4"><div><h3 className="font-semibold text-gray-900">Creative for each placement</h3><p className="mt-1 text-sm text-gray-600">Upload placement-specific media, enter a URL, or reuse another selected placement’s creative.</p></div>
              {!formData.placements.length&&<p className="rounded-lg border border-dashed border-gray-300 p-4 text-sm text-gray-600">Choose at least one placement to add its media.</p>}
              {formData.placements.map(item=>{
                const label=placementLabel(item.placement),guide=AD_IMAGE_GUIDANCE[item.placement],otherMedia=formData.placements.filter(other=>other.placement!==item.placement&&other.content_url);
                return <section key={item.placement} aria-label={`${label} creative`} className="min-w-0 space-y-3 rounded-xl border border-gray-300 bg-gray-50 p-4">
                  <h4 className="font-bold text-gray-900">{label}</h4><p id={`admin-ad-guide-${item.placement}`} className="text-sm leading-relaxed text-gray-700"><strong>Recommended image: {guide?.size} px (3:1).</strong> {guide?.tip} Your entire image is shown without cropping.</p>
                  <div><Label htmlFor={`admin-ad-type-${item.placement}`}>Content type</Label><Select value={item.type} disabled={formLocked} onValueChange={type=>changeMedia(item.placement,{type,content_url:''})}><SelectTrigger id={`admin-ad-type-${item.placement}`}><SelectValue/></SelectTrigger><SelectContent><SelectItem value="image">Image</SelectItem><SelectItem value="video">Video</SelectItem><SelectItem value="html">HTML</SelectItem></SelectContent></Select></div>
                  {item.type==='html'?<div><Label htmlFor={`admin-ad-content-${item.placement}`}>HTML content *</Label><Textarea id={`admin-ad-content-${item.placement}`} value={item.content_url} maxLength={65536} onChange={event=>changeMedia(item.placement,{type:item.type,content_url:event.target.value})} placeholder="<div>Your HTML content here…</div>" rows={5}/><p className="mt-1 text-xs text-gray-600">Maximum 64 KB. HTML displays in an isolated frame; scripts and forms are blocked.</p></div>:<div className="space-y-2"><Label htmlFor={`admin-ad-content-${item.placement}`}>{item.type==='video'?'Video':'Image'} URL or upload *</Label><div className="flex flex-col gap-2 sm:flex-row"><Input id={`admin-ad-content-${item.placement}`} value={item.content_url} onChange={event=>changeMedia(item.placement,{type:item.type,content_url:event.target.value})} placeholder={`Enter an HTTPS ${item.type} URL or upload below`} className="min-w-0 flex-1"/><Button type="button" variant="outline" aria-label={`Upload ${label} ${item.type}`} aria-describedby={`admin-ad-guide-${item.placement}`} onClick={()=>fileInputs.current[item.placement]?.click()} disabled={formLocked}><Upload className="mr-2 h-4 w-4"/>Upload</Button></div><input ref={element=>{fileInputs.current[item.placement]=element;}} type="file" aria-label={`${label} ${item.type} file`} accept={item.type==='image'?'image/png,image/jpeg,image/webp,image/gif':'video/mp4,video/webm,video/ogg'} onChange={event=>handleFileUpload(event,item.placement)} disabled={formLocked} className="hidden"/><p className="text-xs text-gray-600">PNG, JPEG, GIF, WebP, MP4, WebM or OGG. Maximum 10 MB per file.</p>{uploadingPlacement===item.placement&&<p role="status" className="flex items-center gap-2 text-sm text-purple-800"><Loader2 className="h-4 w-4 animate-spin"/>Uploading and checking this media…</p>}</div>}
                  {otherMedia.length>0&&<label className="block text-sm font-medium text-gray-700">Reuse another placement’s creative<select aria-label={`Reuse creative for ${label}`} value="" disabled={formLocked} onChange={event=>reuseMedia(item.placement,event.target.value)} className="mt-1 w-full min-w-0 rounded-lg border border-gray-300 bg-white p-2 text-sm text-gray-900"><option value="">Choose an existing creative…</option>{otherMedia.map(other=><option key={other.placement} value={other.placement}>{placementLabel(other.placement)} · {other.type}</option>)}</select></label>}
                  <ManualAdPreview creative={item} title={`${label} advertisement preview`}/>
                </section>;
              })}
            </div>
            <div><Label htmlFor="link_url">Destination link (optional)</Label><Input id="link_url" value={formData.link_url} onChange={event=>changeForm({...formData,link_url:event.target.value})} placeholder="https://example.com/promo"/><p className="mt-1 text-sm text-gray-600">The same destination is used for every selected placement.</p></div>
            <div className="grid gap-4 sm:grid-cols-2"><div><Label htmlFor="duration">Display duration (seconds)</Label><Input id="duration" type="number" min="1" value={formData.duration_seconds} onChange={event=>changeForm({...formData,duration_seconds:parseInt(event.target.value)||10})}/></div><div><Label htmlFor="order">Display order</Label><Input id="order" type="number" min="0" value={formData.display_order} onChange={event=>changeForm({...formData,display_order:parseInt(event.target.value)||0})}/></div></div>
            <div className="flex items-center gap-2"><Switch id="is_active" checked={formData.is_active} disabled={formLocked} onCheckedChange={is_active=>changeForm({...formData,is_active})}/><Label htmlFor="is_active">Active (show this ad)</Label></div>
            <div className="border-t pt-4 space-y-4">
              <h4 className="text-sm font-semibold text-gray-900">Display Rules</h4>
              <p className="text-xs text-gray-500 -mt-3">Rules are evaluated per device. Leave optional fields blank for "no restriction".</p>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="priority">Priority</Label>
                  <Input
                    id="priority"
                    type="number"
                    value={formData.priority}
                    onChange={(e) => changeForm({ ...formData, priority: parseInt(e.target.value) || 0 })}
                  />
                  <p className="text-xs text-gray-500 mt-1">Higher priority shows first</p>
                </div>
                <div>
                  <Label>Days of Week</Label>
                  <div className="flex flex-wrap gap-1">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => {
                      const active = formData.days_of_week.includes(i);
                      return (
                        <button
                          type="button"
                          key={i}
                          onClick={() => changeForm(prev => ({
                            ...prev,
                            days_of_week: active
                              ? prev.days_of_week.filter(x => x !== i)
                              : [...prev.days_of_week, i]
                          }))}
                          className={`flex-1 h-8 rounded text-xs font-medium ${active ? 'bg-purple-600 text-white' : 'bg-gray-100 text-gray-600'}`}
                        >
                          {d.slice(0, 1)}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs text-gray-500 mt-1">Empty = all days</p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="start_time">Start Time (daily)</Label>
                  <Input
                    id="start_time"
                    type="time"
                    value={formData.start_time_of_day}
                    onChange={(e) => changeForm({ ...formData, start_time_of_day: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="end_time">End Time (daily)</Label>
                  <Input
                    id="end_time"
                    type="time"
                    value={formData.end_time_of_day}
                    onChange={(e) => changeForm({ ...formData, end_time_of_day: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="max_day">Max Views / Day</Label>
                  <Input
                    id="max_day"
                    type="number"
                    min="0"
                    value={formData.max_views_per_day}
                    onChange={(e) => changeForm({ ...formData, max_views_per_day: parseInt(e.target.value) || 0 })}
                  />
                  <p className="text-xs text-gray-500 mt-1">0 = unlimited</p>
                </div>
                <div>
                  <Label htmlFor="max_session">Max Views / Session</Label>
                  <Input
                    id="max_session"
                    type="number"
                    min="0"
                    value={formData.max_views_per_session}
                    onChange={(e) => changeForm({ ...formData, max_views_per_session: parseInt(e.target.value) || 0 })}
                  />
                  <p className="text-xs text-gray-500 mt-1">0 = unlimited</p>
                </div>
              </div>

              <div>
                <Label htmlFor="target_merchants">Target Merchant IDs</Label>
                <Input
                  id="target_merchants"
                  value={formData.target_merchant_ids.join(', ')}
                  onChange={(e) => changeForm({ ...formData, target_merchant_ids: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
                  placeholder="Comma-separated. Empty = all merchants"
                />
              </div>
              <div>
                <Label htmlFor="target_dealers">Target Dealer IDs</Label>
                <Input
                  id="target_dealers"
                  value={formData.target_dealer_ids.join(', ')}
                  onChange={(e) => changeForm({ ...formData, target_dealer_ids: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
                  placeholder="Comma-separated. Empty = all dealers"
                />
              </div>
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-purple-300 bg-purple-50 p-4 text-sm text-purple-950"><input type="checkbox" checked={approvalConfirmed} onChange={event=>setApprovalConfirmed(event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-purple-600"/><span><span className="flex items-center gap-2 font-bold"><ShieldCheck className="h-4 w-4"/>I approve all selected placement creatives.</span><span className="mt-1 block leading-relaxed">Saving approves every image, video or HTML creative in this ad. Active ads can appear immediately wherever their schedule and targeting rules allow.</span></span></label>
          </fieldset>
          {formError&&<p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{formError}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={handleCloseDialog} disabled={isSaving}>{isUploading?'Cancel upload and close':'Cancel'}</Button><Button type="submit" disabled={formLocked||!approvalConfirmed||!formData.placements.length}>{isSaving&&<Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{editingAd?'Save and approve':'Create and approve'} advertisement</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
